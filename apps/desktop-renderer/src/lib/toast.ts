// A tiny non-blocking notification channel. It replaces window.alert, which
// froze the whole app until dismissed.

export type Toast = { id: number; message: string; tone: "good" | "bad" | "info" };

type Listener = (toasts: Toast[]) => void;

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();

const emit = () => listeners.forEach((listener) => listener(toasts));

const inferTone = (message: string): Toast["tone"] =>
  /unable|unavailable|fail|could not|couldn't|error|not available/i.test(message) ? "bad" : "good";

export const dismissToast = (id: number) => {
  toasts = toasts.filter((toast) => toast.id !== id);
  emit();
};

export const notify = (message: string, tone: Toast["tone"] = inferTone(message)) => {
  const id = nextId++;
  toasts = [...toasts.slice(-2), { id, message, tone }];
  emit();
  // Errors stay until dismissed so they cannot be missed; confirmations fade.
  if (tone !== "bad") {
    window.setTimeout(() => dismissToast(id), 7000);
  }
};

export const subscribeToasts = (listener: Listener) => {
  listeners.add(listener);
  listener(toasts);
  return () => {
    listeners.delete(listener);
  };
};
