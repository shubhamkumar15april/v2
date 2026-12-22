import { expect, test } from "@fixtures";

const lightBackground = { hex: "#E0F2FE", rgb: "rgb(224, 242, 254)" };
const darkBackground = { hex: "#151B29", rgb: "rgb(21, 27, 41)" };
const glassFilter = "blur(20px) saturate(1.35)";

test.describe("Demo appearance", { tag: ["@demo", "@appearance"] }, () => {
  test("theme colours and transparency persist separately for light and dark", async ({ app, page }) => {
    const settings = app.settings;
    const cdp = await page.context().newCDPSession(page);
    const reducedTransparency = (value: "reduce" | "no-preference") =>
      cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value }] });
    await reducedTransparency("no-preference");

    await test.step("customise light mode", async () => {
      await settings.openAppearance();
      await settings.setColorMode("light");
      await expect(settings.preview).toHaveCSS("backdrop-filter", glassFilter);
      await settings.showBackgroundControls();
      await settings.setPageBackground(lightBackground.hex);
      await expect(settings.body).toHaveCSS("background-color", lightBackground.rgb);
      await settings.setTransparency(0);
      await expect.poll(() => settings.previewAlpha()).toBe(255);
    });

    await test.step("dark mode keeps its own settings", async () => {
      await settings.setColorMode("dark");
      await expect(settings.transparency).toHaveValue("56");
      await expect(settings.pageBackground).not.toHaveValue(lightBackground.hex);
      await settings.setPageBackground(darkBackground.hex);
      await expect(settings.body).toHaveCSS("background-color", darkBackground.rgb);
      await settings.applyPreset("Standard Gym Desk");
    });

    await test.step("both modes survive a reload; light reset leaves dark alone", async () => {
      await page.reload();
      await expect(settings.colorMode).toHaveValue("dark");
      await expect(settings.body).toHaveCSS("background-color", darkBackground.rgb);
      await settings.colorMode.selectOption("light");
      await expect(settings.transparency).toHaveValue("0");
      await expect(settings.body).toHaveCSS("background-color", lightBackground.rgb);
      await settings.resetLightCustomizations();
      await expect(settings.transparency).toHaveValue("56");
      await expect(settings.body).not.toHaveCSS("background-color", lightBackground.rgb);
      await settings.colorMode.selectOption("dark");
      await expect(settings.body).toHaveCSS("background-color", darkBackground.rgb);
    });

    await test.step("reduced-transparency preference is honoured until overridden", async () => {
      await reducedTransparency("reduce");
      await expect(settings.transparency).toHaveValue("0");
      await expect(settings.preview).toHaveCSS("backdrop-filter", "none");
      await settings.setTransparency(70);
      await expect(settings.preview).toHaveCSS("backdrop-filter", glassFilter);
    });
  });
});
