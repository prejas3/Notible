import { currentLocaleTag } from "../../src/core/app/core-i18n.ts";

/** Read the UI's locale during render, including before <html lang> is updated. */
export function appLocale(): string {
  return typeof localStorage === "undefined" ? "en-GB" : currentLocaleTag();
}
