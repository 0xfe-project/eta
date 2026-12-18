import { expect, test } from "nsh/test";
import {
  activeToasts,
  attachToastView,
  claimToastEntrance,
  dismissToast,
  finishToastExit,
  runToastAction,
  showToast,
  toastLeaving,
} from "../src/shared/toast-store";

function lastToastId(): number {
  return activeToasts().at(-1)!.id;
}

function clearToasts(): void {
  for (const toast of activeToasts()) dismissToast(toast.id);
}

test("a toast dismissed while no view shows it is removed at once", () => {
  clearToasts();
  showToast({ title: "Saved" });
  dismissToast(lastToastId());
  expect(activeToasts().length).toBe(0);
});

test("a toast on screen stays after dismissal until its exit ends", () => {
  clearToasts();
  showToast({ title: "Saved" });
  const id = lastToastId();
  const detach = attachToastView(id);
  dismissToast(id);
  expect(activeToasts().length).toBe(1);
  expect(toastLeaving(id)).toBe(true);
  finishToastExit(id);
  expect(activeToasts().length).toBe(0);
  detach();
});

test("a toast still shown by one of two views stays until it is dismissed and its exit ends", () => {
  clearToasts();
  showToast({ title: "Saved" });
  const id = lastToastId();
  const first = attachToastView(id);
  const second = attachToastView(id);
  first();
  expect(activeToasts().length).toBe(1);
  dismissToast(id);
  expect(toastLeaving(id)).toBe(true);
  expect(activeToasts().length).toBe(1);
  finishToastExit(id);
  expect(activeToasts().length).toBe(0);
  second();
});

test("a toast on its way out does not count toward the three", () => {
  clearToasts();
  showToast({ title: "one" });
  showToast({ title: "two" });
  showToast({ title: "three" });
  const id = lastToastId();
  const detach = attachToastView(id);
  dismissToast(id);
  showToast({ title: "four" });
  expect(
    activeToasts()
      .map((toast) => toast.title)
      .join(","),
  ).toBe("one,two,three,four");
  finishToastExit(id);
  detach();
});

test("a toast action runs once even when pressed twice", () => {
  clearToasts();
  let runs = 0;
  showToast({
    title: "Deleted",
    action: {
      label: "Undo",
      onPress: () => {
        runs += 1;
      },
    },
  });
  const id = lastToastId();
  const detach = attachToastView(id);
  runToastAction(id);
  runToastAction(id);
  expect(runs).toBe(1);
  detach();
});

test("a toast entrance is claimed once for its toast", () => {
  clearToasts();
  showToast({ title: "Entering" });
  const id = lastToastId();
  expect(claimToastEntrance(id)).toBe(true);
  expect(claimToastEntrance(id)).toBe(false);
});

test("a fourth toast pushes out the oldest at once", () => {
  clearToasts();
  showToast({ title: "one" });
  showToast({ title: "two" });
  showToast({ title: "three" });
  showToast({ title: "four" });
  expect(
    activeToasts()
      .map((toast) => toast.title)
      .join(","),
  ).toBe("two,three,four");
});
