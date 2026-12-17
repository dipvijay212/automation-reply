import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Runs the effect without a browser: React is reduced to calling it once. */
const effect = vi.hoisted(() => ({ run: null as null | (() => void | (() => void)) }));
vi.mock("react", async (original) => ({
  ...(await original<object>()),
  useEffect: (run: () => void | (() => void)) => (effect.run = run),
}));
const { ClickCounter } = await import("@/components/shop/click-counter");

class FakeElement {
  constructor(private code: string | null) {}
  closest() {
    return this.code === null ? null : this;
  }
  getAttribute() {
    return this.code;
  }
}
const sendBeacon = vi.fn();
let listeners: Record<string, (event: unknown) => void>;

function mount(productCode?: string, navigator: object = {}) {
  vi.stubGlobal("navigator", { sendBeacon, ...navigator });
  ClickCounter({ productCode });
  return effect.run!();
}
const click = (code: string | null, type = "click", button = 0) =>
  listeners[type]?.({ type, button, target: new FakeElement(code) });
const sent = () => sendBeacon.mock.calls.map(([, body]) => JSON.parse(body as string));

beforeEach(() => {
  listeners = {};
  sendBeacon.mockReset();
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("document", {
    addEventListener: (type: string, fn: (event: unknown) => void) => (listeners[type] = fn),
    removeEventListener: (type: string) => delete listeners[type],
  });
});
afterEach(() => vi.unstubAllGlobals());

it("counts a product once per list view, and only shopping buttons", () => {
  mount();
  click("DK-0001");
  click("DK-0001");
  click("DK-0002", "auxclick", 1);
  click("DK-0003", "auxclick", 2);
  click(null);
  expect(sendBeacon.mock.calls[0]![0]).toBe("/api/shop-events");
  expect(sent()).toEqual([
    { event: "list_click", code: "DK-0001" },
    { event: "list_click", code: "DK-0002" },
  ]);
});

it("counts the view and the click on a product's page, until it is left", () => {
  const leave = mount("DK-0001");
  click("DK-0001");
  (leave as () => void)();
  click("DK-0001");
  expect(sent()).toEqual([
    { event: "product_view", code: "DK-0001" },
    { event: "product_click", code: "DK-0001" },
  ]);
});

it("respects Do Not Track and Global Privacy Control", () => {
  for (const signal of [{ doNotTrack: "1" }, { globalPrivacyControl: true }]) {
    mount("DK-0001", signal);
    click("DK-0001");
  }
  expect(sendBeacon).not.toHaveBeenCalled();
});
