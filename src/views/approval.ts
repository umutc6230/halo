import { app, watch, type Approval } from "../app";
import { invokeRaw } from "../ipc";
import { layer, type Layer } from "../notch";
import { S } from "../strings";
import { el } from "./dom";

/** Tam islem metni kaydirilabilir; karar yalniz gorunen istegin kimligine baglidir. */
export function approvalLayer(): Layer {
  const L = layer("approval", 420, 140, (n) => n.approving);
  L.el.setAttribute("role", "dialog");
  L.el.setAttribute("aria-modal", "true");
  L.el.setAttribute("aria-label", S.approvalTitle);
  const title = el("div", "approval-title");
  const content = el("pre", "approval-content");
  content.tabIndex = 0;
  const footer = el("div", "approval-footer");
  const status = el("span", "approval-status");
  status.setAttribute("role", "status");
  const deny = el("button", "pill");
  const approve = el("button", "pill primary");
  footer.append(status, deny, approve);
  L.el.append(title, content, footer);
  let shown: Approval | undefined;
  let sending = false;
  let needsFocus = false;

  const render = () => {
    const next = app.approvals[0];
    if (next !== shown) {
      shown = next;
      sending = false;
      needsFocus = !!next;
      title.textContent = S.approvalTitle;
      content.textContent = next ? `${next.title}\n\n${next.detail}` : "";
      content.scrollTop = 0;
    }
    status.textContent = `${app.approvals.length} ${S.approvalPending}`;
    deny.textContent = S.deny;
    approve.textContent = S.approve;
    deny.disabled = approve.disabled = sending || !shown;
  };
  const answer = async (ok: boolean) => {
    if (!shown || sending) return;
    const id = shown.id;
    sending = true;
    render();
    try {
      await invokeRaw("approval_answer", { id, ok });
      // approval-done authoritative: timeout ya da karar kuyruktan kaldirir.
    } catch {
      if (shown?.id !== id) return;
      sending = false;
      render();
      status.textContent = S.failed;
    }
  };
  deny.onclick = () => void answer(false);
  approve.onclick = () => void answer(true);
  L.el.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const items: HTMLElement[] = [content, deny, approve].filter((x) => !(x instanceof HTMLButtonElement && x.disabled));
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
    e.preventDefault();
    items[next].focus();
  });
  L.frame = () => {
    if (needsFocus && L.alpha.x > 0.95) {
      needsFocus = false;
      content.focus({ preventScroll: true });
    }
  };
  watch("approval", render);
  watch("settings", render);
  render();
  return L;
}
