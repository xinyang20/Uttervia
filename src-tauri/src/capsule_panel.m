#import <AppKit/AppKit.h>

// Tauri continues to own the capsule's geometry and visibility. Its child panel
// presents the same web view and receives mouse events without activating Uttervia.
@interface UtterviaCapsulePanel : NSPanel
@end

@implementation UtterviaCapsulePanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }

- (void)parentResized:(NSNotification *)notification {
    NSWindow *parent = notification.object;
    [self setFrame:parent.frame display:YES];
}
@end

void uttervia_install_capsule_panel(void *nativeWindow) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    NSView *content = window.contentView;
    UtterviaCapsulePanel *panel = [[UtterviaCapsulePanel alloc]
        initWithContentRect:window.frame
                  styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                    backing:NSBackingStoreBuffered
                      defer:NO];
    panel.opaque = NO;
    panel.backgroundColor = NSColor.clearColor;
    panel.hasShadow = NO;
    panel.hidesOnDeactivate = NO;
    panel.level = window.level;
    panel.collectionBehavior = window.collectionBehavior;
    panel.releasedWhenClosed = NO;

    window.contentView = [[NSView alloc] initWithFrame:content.bounds];
    panel.contentView = content;
    window.ignoresMouseEvents = YES;
    [window addChildWindow:panel ordered:NSWindowAbove];
    [[NSNotificationCenter defaultCenter] addObserver:panel
                                             selector:@selector(parentResized:)
                                                 name:NSWindowDidResizeNotification
                                               object:window];
}
