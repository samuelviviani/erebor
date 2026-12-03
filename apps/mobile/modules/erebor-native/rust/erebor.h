// C ABI of crates/erebor-mobile. Every function returns a JSON string,
// {"ok": …} or {"err": "<code>"}, to be released with erebor_free.
#pragma once

char *erebor_init(const char *data_dir, const char *name);
char *erebor_call(const char *cmd, const char *args_json);
void erebor_free(char *s);
