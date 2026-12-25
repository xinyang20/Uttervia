//! A catalog is resolved once per transfer. Only built-in paths are ever downloaded.
use super::{DownloadSource, GEMMA_FOLDER, GEMMA_REPO, REPO, SPEECH, WRITING};
use reqwest::{Client, Response};
use serde_json::Value;
use std::time::Duration;

pub(super) struct Catalog {
    pub revision: String,
    pub files: Vec<(&'static str, u64)>,
    pub urls: Vec<String>,
}

pub(super) fn total(files: &[(&str, u64)]) -> u64 {
    if files.iter().any(|(_, size)| *size == 0) {
        return 0;
    }
    files.iter().map(|(_, size)| *size).sum()
}

pub(super) fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("Uttervia/", env!("CARGO_PKG_VERSION")))
        .referer(false)
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

fn revision(value: &str) -> Option<&str> {
    (value.len() == 40 && value.bytes().all(|c| c.is_ascii_hexdigit())).then_some(value)
}

async fn json(client: &Client, url: String) -> Option<Value> {
    let response = client
        .get(url)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    response.json().await.ok()
}

fn length(response: &Response) -> Option<u64> {
    if !response.status().is_success() {
        return None;
    }
    let header = |key: &str| response.headers().get(key)?.to_str().ok();
    if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
        return header("content-range")?.rsplit_once('/')?.1.parse().ok();
    }
    header("content-length")
        .or_else(|| header("x-linked-size"))?
        .parse()
        .ok()
}

async fn probe(client: &Client, url: &str) -> u64 {
    for req in [
        client.head(url),
        client.get(url).header("Range", "bytes=0-0"),
    ] {
        if let Ok(r) = req
            .header("Accept-Encoding", "identity")
            .timeout(Duration::from_secs(8))
            .send()
            .await
        {
            if let Some(size) = length(&r).filter(|n| *n > 0) {
                return size;
            }
        }
    }
    0
}

fn listed_size(list: &Value, name: &str) -> Option<u64> {
    let files = list["siblings"]
        .as_array()
        .or_else(|| list["Data"]["Files"].as_array())?;
    let file = files
        .iter()
        .find(|item| item["rfilename"] == name || item["Path"] == name)?;
    file["size"]
        .as_u64()
        .or_else(|| file["Size"].as_u64())
        .filter(|size| *size > 0)
}

impl DownloadSource {
    fn base(self) -> &'static str {
        match self {
            Self::HuggingFace => "https://huggingface.co",
            Self::HfMirror => "https://hf-mirror.com",
            Self::Modelscope => "https://modelscope.cn/models",
        }
    }

    pub(super) fn url(self, path: &str, rev: &str) -> String {
        let (folder, file) = path.split_once('/').unwrap_or(("", path));
        let repo = if folder == GEMMA_FOLDER {
            GEMMA_REPO
        } else {
            REPO
        };
        format!("{}/{repo}/resolve/{rev}/{file}", self.base())
    }

    async fn snapshot(self, client: &Client, repo: &str, first: &str) -> Option<(String, Value)> {
        if matches!(self, Self::Modelscope) {
            let api = format!("https://modelscope.cn/api/v1/models/{repo}");
            let revisions = json(client, format!("{api}/revisions")).await?;
            let branch = revisions["Data"]["RevisionMap"]["Branches"]
                .as_array()?
                .iter()
                .find(|item| item["Revision"] == "master")?;
            let rev = revision(branch["Sha"].as_str()?)?;
            let list = json(
                client,
                format!("{api}/repo/files?Revision={rev}&Recursive=true"),
            )
            .await
            .unwrap_or_default();
            return Some((rev.to_owned(), list));
        }
        let list = json(
            client,
            format!("{}/api/models/{repo}?blobs=true", self.base()),
        )
        .await
        .unwrap_or_default();
        if let Some(rev) = list["sha"].as_str().and_then(revision) {
            return Some((rev.to_owned(), list));
        }
        // The redirect itself carries the commit when the catalog API is unavailable.
        let head = Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .ok()?
            .head(self.url(first, "main"))
            .send()
            .await
            .ok()?;
        let rev = revision(head.headers().get("x-repo-commit")?.to_str().ok()?)?;
        Some((rev.to_owned(), Value::Null))
    }

    pub(super) async fn catalog(self, client: &Client, writing: bool) -> Result<Catalog, String> {
        let (repo, paths) = if writing {
            (GEMMA_REPO, WRITING)
        } else {
            (REPO, SPEECH)
        };
        let (rev, list) = self
            .snapshot(client, repo, paths[0])
            .await
            .ok_or("无法获取模型版本，请重试或切换下载源。")?;
        let urls: Vec<_> = paths.iter().map(|p| self.url(p, &rev)).collect();
        let files = futures_util::future::join_all(paths.iter().zip(&urls).map(|(&path, url)| {
            let size = listed_size(&list, path.split_once('/').unwrap().1);
            async move {
                (
                    path,
                    match size {
                        Some(n) => n,
                        None => probe(client, url).await,
                    },
                )
            }
        }))
        .await;
        if files
            .iter()
            .any(|(_, size)| *size > 32 * 1024 * 1024 * 1024)
        {
            return Err("模型大小异常，请切换下载源。".into());
        }
        Ok(Catalog {
            revision: rev,
            files,
            urls,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn sources_have_independent_sizes_and_fixed_revisions() {
        let hf = json!({"siblings":[{"rfilename":"a","size":111}]});
        let ms = json!({"Data":{"Files":[{"Path":"a","Size":222}]}});
        assert_eq!(listed_size(&hf, "a"), Some(111));
        assert_eq!(listed_size(&ms, "a"), Some(222));
        assert_eq!(listed_size(&ms, "b"), None);
        assert_eq!(total(&[("a", 111), ("b", 0)]), 0);
        assert!(revision("../main").is_none());
        for source in [
            DownloadSource::HuggingFace,
            DownloadSource::HfMirror,
            DownloadSource::Modelscope,
        ] {
            for path in SPEECH.iter().chain(WRITING.iter()) {
                assert!(source.url(path, "snapshot").contains("/resolve/snapshot/"));
            }
        }
    }

    #[tokio::test]
    #[ignore = "read-only network check against all three public repositories"]
    async fn live_catalogs() {
        let client = client().unwrap();
        let checks = [
            DownloadSource::HuggingFace,
            DownloadSource::HfMirror,
            DownloadSource::Modelscope,
        ]
        .into_iter()
        .flat_map(|source| [false, true].map(move |writing| (source, writing)));
        let results = futures_util::future::join_all(checks.map(|(source, writing)| {
            let client = &client;
            async move {
                let c = source.catalog(client, writing).await?;
                let i = if writing { 4 } else { 0 };
                let r = client
                    .get(&c.urls[i])
                    .header("Range", "bytes=0-3")
                    .timeout(Duration::from_secs(30))
                    .send()
                    .await
                    .map_err(|e| e.without_url().to_string())?;
                let observed = length(&r);
                let size = total(&c.files);
                eprintln!("{source:?} writing={writing} total={size} observed={observed:?}");
                if observed != Some(c.files[i].1) || size == 0 {
                    return Err(format!("mismatch: {source:?}"));
                }
                Ok(())
            }
        }))
        .await;
        assert!(results.iter().all(Result::is_ok), "{results:?}");
    }
}
