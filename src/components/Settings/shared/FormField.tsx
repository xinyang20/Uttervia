interface Props {
  label: string
  children: React.ReactNode
}

export function FormField({ label, children }: Props) {
  return (
    <div className="setting-field">
      <label className="setting-field-label">{label}</label>
      <div className="setting-field-control">{children}</div>
    </div>
  )
}
