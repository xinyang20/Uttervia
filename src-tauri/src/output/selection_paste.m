// Paste through the editor's normal input handler and keep the user's pasteboard intact.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

@interface UtterviaPaste : NSObject
@property(copy) NSArray<NSPasteboardItem *> *previous;
@property(strong) NSPasteboard *board;
@property NSInteger change;
@end
@implementation UtterviaPaste
@end

static void *prepare_paste(NSPasteboard *board, const void *bytes, size_t length) {
    @autoreleasepool {
        NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        if (!text) return NULL;
        NSInteger change = board.changeCount;
        NSMutableArray *previous = [NSMutableArray array];
        for (NSPasteboardItem *item in board.pasteboardItems) {
            NSPasteboardItem *copy = [NSPasteboardItem new];
            for (NSString *type in item.types) {
                NSData *data = [item dataForType:type];
                if (!data || ![copy setData:data forType:type]) return NULL;
            }
            [previous addObject:copy];
        }
        if (board.changeCount != change) return NULL;
        UtterviaPaste *operation = [UtterviaPaste new];
        operation.board = board;
        operation.previous = previous;
        [board clearContents];
        if (![board setString:text forType:NSPasteboardTypeString]) {
            [board writeObjects:previous];
            return NULL;
        }
        operation.change = board.changeCount;
        return (__bridge_retained void *)operation;
    }
}

void *uttervia_begin_paste(const void *bytes, size_t length) {
    return prepare_paste(NSPasteboard.generalPasteboard, bytes, length);
}

// Return the main application's PID (AX elements in Chromium can belong to a helper).
int uttervia_codex_pid(void) {
    @autoreleasepool {
        NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
        return [app.bundleIdentifier isEqualToString:@"com.openai.codex"] ? app.processIdentifier : 0;
    }
}

bool uttervia_post_paste(void *token, int pid) {
    @autoreleasepool {
        UtterviaPaste *operation = (__bridge UtterviaPaste *)token;
        if (pid <= 0 || uttervia_codex_pid() != pid ||
            operation.board.changeCount != operation.change) return false;
        CGEventRef down = CGEventCreateKeyboardEvent(NULL, 9, true);
        CGEventRef up = CGEventCreateKeyboardEvent(NULL, 9, false);
        bool ready = down && up;
        if (ready) {
            CGEventSetFlags(down, kCGEventFlagMaskCommand);
            CGEventSetFlags(up, kCGEventFlagMaskCommand);
            CGEventPostToPid(pid, down);
            CGEventPostToPid(pid, up);
        }
        if (up) CFRelease(up);
        if (down) CFRelease(down);
        return ready;
    }
}

void uttervia_finish_paste(void *token) {
    @autoreleasepool {
        UtterviaPaste *operation = (__bridge_transfer UtterviaPaste *)token;
        NSPasteboard *board = operation.board;
        if (board.changeCount == operation.change) {
            [board clearContents];
            if (operation.previous.count) [board writeObjects:operation.previous];
        }
    }
}
