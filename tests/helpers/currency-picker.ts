// Drive the M3-06 currency picker (a combobox) the way a person does: open it, type the code, pick the option.
import type { Page } from "@playwright/test";

export async function pickCurrency(page: Page, code: string): Promise<void> {
  const box = page.getByTestId("currency-picker");
  await box.click();
  await box.fill(code);
  await page.getByTestId(`currency-option-${code}`).click();
}
