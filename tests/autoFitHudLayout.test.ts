import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  computeAutoFitHudLayout,
  computePopupAwareHudMetrics,
} from "../services/multitaskingRuntime";

const VIEWPORT_MATRIX = [
  { name: "tiny phone portrait 320x568", width: 320, height: 568, isPortrait: true, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "phone portrait 390x844", width: 390, height: 844, isPortrait: true, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "phone landscape 667x375", width: 667, height: 375, isPortrait: false, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "phone landscape 844x390", width: 844, height: 390, isPortrait: false, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "compact phone landscape 568x320", width: 568, height: 320, isPortrait: false, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "popup compact 280x360", width: 280, height: 360, isPortrait: true, inMultiWindow: true, showTouchControls: true, touchHudScale: 1 },
  { name: "popup compact 320x420", width: 320, height: 420, isPortrait: true, inMultiWindow: true, showTouchControls: true, touchHudScale: 1 },
  { name: "popup landscape 360x280", width: 360, height: 280, isPortrait: false, inMultiWindow: true, showTouchControls: true, touchHudScale: 1 },
  { name: "split-screen 460x640", width: 460, height: 640, isPortrait: true, inMultiWindow: true, showTouchControls: true, touchHudScale: 1 },
  { name: "split-screen desktop 540x720", width: 540, height: 720, isPortrait: true, inMultiWindow: false, showTouchControls: false, touchHudScale: 1 },
  { name: "tablet portrait 768x1024", width: 768, height: 1024, isPortrait: true, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "tablet landscape 1024x768", width: 1024, height: 768, isPortrait: false, inMultiWindow: false, showTouchControls: true, touchHudScale: 1 },
  { name: "desktop HD 1280x720", width: 1280, height: 720, isPortrait: false, inMultiWindow: false, showTouchControls: false, touchHudScale: 1 },
  { name: "TV FHD 1920x1080", width: 1920, height: 1080, isPortrait: false, inMultiWindow: false, showTouchControls: false, touchHudScale: 1 },
  { name: "high scale 1.6 on 360x360", width: 360, height: 360, isPortrait: false, inMultiWindow: true, showTouchControls: true, touchHudScale: 1.6 },
  { name: "high scale 1.6 on 667x375", width: 667, height: 375, isPortrait: false, inMultiWindow: false, showTouchControls: true, touchHudScale: 1.6 },
  { name: "high scale 1.6 on 320x568", width: 320, height: 568, isPortrait: true, inMultiWindow: false, showTouchControls: true, touchHudScale: 1.6 },
];

describe("Auto-Fit Responsive HUD Layout", () => {
  for (const vp of VIEWPORT_MATRIX) {
    it(`keeps all HUD controls inside bounds for ${vp.name}`, () => {
      const layout = computeAutoFitHudLayout({
        ...vp,
        hasGamepad: false,
      });

      assert.ok(
        layout.topLeftMaxWidthPx + layout.topBarWidthPx <= vp.width,
        `top bar collision on ${vp.name}: left=${layout.topLeftMaxWidthPx}, right=${layout.topBarWidthPx}, width=${vp.width}`
      );
      assert.ok(
        layout.topDrawerMaxHeightPx >= 110 && layout.topDrawerMaxHeightPx < vp.height,
        `drawer max-height out of bounds on ${vp.name}: ${layout.topDrawerMaxHeightPx} vs ${vp.height}`
      );
      assert.ok(
        layout.topDrawerWidthPx <= vp.width,
        `drawer width overflows on ${vp.name}: ${layout.topDrawerWidthPx} vs ${vp.width}`
      );
      assert.ok(
        layout.centerMaxWidthPx >= 120,
        `center hotbar too narrow on ${vp.name}: ${layout.centerMaxWidthPx}`
      );
      assert.ok(
        layout.hotbarSlotPx >= 28 && layout.hotbarSlotPx <= 42,
        `hotbar slot size out of range on ${vp.name}: ${layout.hotbarSlotPx}`
      );

      if (vp.showTouchControls) {
        assert.ok(
          layout.joystickPx + layout.actionClusterWidthPx + layout.controlPadX * 2 <= vp.width,
          `touch controls overflow width on ${vp.name}: joy=${layout.joystickPx}, actionW=${layout.actionClusterWidthPx}, padX=${layout.controlPadX}, width=${vp.width}`
        );
        assert.ok(
          layout.actionClusterHeightPx <= vp.height - layout.topBarHeightPx,
          `action cluster overlaps top bar on ${vp.name}: actionH=${layout.actionClusterHeightPx}, avail=${vp.height - layout.topBarHeightPx}`
        );
      }
    });
  }

  it("switches action cluster to horizontal row on ultra-short landscape viewports", () => {
    const shortLandscape = computeAutoFitHudLayout({
      width: 360,
      height: 280,
      isPortrait: false,
      inMultiWindow: true,
      showTouchControls: true,
      touchHudScale: 1.4,
      hasGamepad: false,
    });
    assert.equal(shortLandscape.actionLayout, "row");
    assert.equal(shortLandscape.menuCollapseCinemaLabel, true);
  });

  it("hides wide PC/PS4 controls legend card in narrow split-screen windows", () => {
    const split = computeAutoFitHudLayout({
      width: 540,
      height: 720,
      isPortrait: true,
      inMultiWindow: false,
      showTouchControls: false,
      touchHudScale: 1,
      hasGamepad: true,
    });
    assert.equal(split.hideControlsCard, true);

    const desktop = computeAutoFitHudLayout({
      width: 1280,
      height: 720,
      isPortrait: false,
      inMultiWindow: false,
      showTouchControls: false,
      touchHudScale: 1,
      hasGamepad: true,
    });
    assert.equal(desktop.hideControlsCard, false);
  });

  it("preserves legacy computePopupAwareHudMetrics contract", () => {
    const popup280 = computePopupAwareHudMetrics({
      width: 280,
      height: 360,
      inMultiWindow: true,
      isPortrait: true,
      touchHudScale: 1,
    });
    assert.equal(popup280.isPopupCompact, true);
    assert.equal(popup280.topLeftMaxWidthClass, "max-w-[calc(100%-148px)]");
    assert.ok(popup280.hotbarScaleClass.includes("scale-[0.70]"));
  });

  it("enforces scrollable drawers, collapsed mobile panorama toggle, and safe VoxelSubmenuHeader in source", () => {
    const appSrc = fs.readFileSync(path.resolve("App.tsx"), "utf8");
    const panoramaSrc = fs.readFileSync(path.resolve("components/MenuPanorama3D.tsx"), "utf8");
    const shellSrc = fs.readFileSync(path.resolve("components/VoxelUiShell.tsx"), "utf8");

    assert.ok(appSrc.includes("computeAutoFitHudLayout("));
    assert.ok(appSrc.includes("maxHeight: `${autoFitHud.topDrawerMaxHeightPx}px`"));
    assert.ok(appSrc.includes("auto-fit-scroll"));
    assert.ok(appSrc.includes("style={{ width: `${autoFitHud.hotbarSlotPx}px`, height: `${autoFitHud.hotbarSlotPx}px` }}"));
    assert.ok(panoramaSrc.includes('className="hidden sm:inline"'));
    assert.ok(panoramaSrc.includes("env(safe-area-inset-top)"));
    assert.ok(shellSrc.includes("max-w-[60vw]"));
  });
});
