import { expect, test } from "nsh/test";
import {
  clampPaneWidth,
  draggedPaneWidth,
  paneLimits,
  parsePaneWidth,
} from "../src/app/pane-width";

test("a width is rounded and held to the pane's range", () => {
  expect(clampPaneWidth("sidebar", 100)).toBe(260);
  expect(clampPaneWidth("sidebar", 9999)).toBe(420);
  expect(clampPaneWidth("sidebar", 300.6)).toBe(301);
  expect(clampPaneWidth("panel", 100)).toBe(320);
  expect(clampPaneWidth("panel", 9999)).toBe(720);
  expect(clampPaneWidth("panel", 500)).toBe(500);
});

test("a width that is not a number is the pane's default", () => {
  expect(clampPaneWidth("sidebar", Number.NaN)).toBe(288);
  expect(clampPaneWidth("panel", Number.POSITIVE_INFINITY)).toBe(400);
  expect(paneLimits.sidebar.fallback).toBe(288);
  expect(paneLimits.panel.fallback).toBe(400);
});

test("a stored width is read back, held to the range, or ignored", () => {
  expect(parsePaneWidth("sidebar", "340")).toBe(340);
  expect(parsePaneWidth("sidebar", "9000")).toBe(420);
  expect(parsePaneWidth("panel", "10")).toBe(320);
  expect(parsePaneWidth("panel", "wide")).toBeUndefined();
  expect(parsePaneWidth("panel", "")).toBeUndefined();
  expect(parsePaneWidth("panel", null)).toBeUndefined();
  expect(parsePaneWidth("panel", undefined)).toBeUndefined();
});

test("dragging the sidebar's right edge right widens it, the panel's left edge left widens it", () => {
  expect(draggedPaneWidth("sidebar", 288, 40)).toBe(328);
  expect(draggedPaneWidth("sidebar", 288, -500)).toBe(260);
  expect(draggedPaneWidth("sidebar", 288, 500)).toBe(420);
  expect(draggedPaneWidth("panel", 400, -50)).toBe(450);
  expect(draggedPaneWidth("panel", 400, 500)).toBe(320);
  expect(draggedPaneWidth("panel", 400, -500)).toBe(720);
});

test("the task page's rail is held to 240–480, 280 by default, and widens as its left edge is dragged left", () => {
  expect(paneLimits.task.fallback).toBe(280);
  expect(clampPaneWidth("task", 100)).toBe(240);
  expect(clampPaneWidth("task", 9999)).toBe(480);
  expect(clampPaneWidth("task", Number.NaN)).toBe(280);
  expect(parsePaneWidth("task", "360")).toBe(360);
  expect(draggedPaneWidth("task", 280, -60)).toBe(340);
  expect(draggedPaneWidth("task", 280, 500)).toBe(240);
  expect(draggedPaneWidth("task", 280, -500)).toBe(480);
});

test("nextPanel is held to 260–720, 292 by default, widens on left drag, narrows on right drag, and parses stored widths", () => {
  expect(paneLimits.nextPanel).toEqual({
    min: 260,
    max: 720,
    fallback: 292,
  });
  expect(clampPaneWidth("nextPanel", 100)).toBe(260);
  expect(clampPaneWidth("nextPanel", 276.4)).toBe(276);
  expect(clampPaneWidth("nextPanel", 9999)).toBe(720);
  expect(clampPaneWidth("nextPanel", Number.NaN)).toBe(292);
  expect(clampPaneWidth("nextPanel", Number.POSITIVE_INFINITY)).toBe(292);
  expect(parsePaneWidth("nextPanel", "268")).toBe(268);
  expect(parsePaneWidth("nextPanel", "180")).toBe(260);
  expect(parsePaneWidth("nextPanel", "900")).toBe(720);
  expect(parsePaneWidth("nextPanel", "wide")).toBeUndefined();
  expect(parsePaneWidth("nextPanel", "")).toBeUndefined();
  expect(parsePaneWidth("nextPanel", null)).toBeUndefined();
  expect(parsePaneWidth("nextPanel", undefined)).toBeUndefined();
  expect(draggedPaneWidth("nextPanel", 292, -80)).toBe(372);
  expect(draggedPaneWidth("nextPanel", 292, 20)).toBe(272);
  expect(draggedPaneWidth("nextPanel", 292, 200)).toBe(260);
  expect(draggedPaneWidth("nextPanel", 292, -600)).toBe(720);
});
