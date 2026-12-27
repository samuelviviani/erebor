// The Rust side of the app (bridge/src/lib.rs). Every call blocks: keep it off the main thread.
#ifndef EREBOR_IOS_H
#define EREBOR_IOS_H
#include <stdbool.h>

/// Open the device registry in `dir` and connect to the computers. NULL, or an error code
/// to free with `erebor_free`. Opening twice does nothing.
char *_Nullable erebor_open(const char *_Nonnull dir, const char *_Nonnull name);
/// Drop every connection (the app leaves the screen). Calls fail until the next open.
void erebor_close(void);
/// Run a `fleet_*` command with JSON arguments: {"ok": …} or {"err": …}, to free.
char *_Nonnull erebor_call(const char *_Nonnull cmd, const char *_Nonnull args);
void erebor_free(char *_Nullable text);

#endif
