import {
  HARD_MIN_NOTIFICATION_GAP_MS,
  createNotificationOffsets,
  getMaxNotificationCount,
} from "./scheduler";

const STORAGE_KEY = "random-timer-settings";
const MAX_TITLE_LENGTH = 100;
const MAX_MESSAGE_LENGTH = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

type Settings = {
  dailyCount: string;
  startTime: string;
  endTime: string;
  title: string;
  message: string;
};

type ValidationResult =
  | {
      ok: true;
      dailyCount: number;
      startMinutes: number;
      endMinutes: number;
      title: string;
      message: string;
      firstError: "";
    }
  | {
      ok: false;
      dailyCount: number;
      startMinutes: number | null;
      endMinutes: number | null;
      title: string;
      message: string;
      firstError: string;
    };

type ValidSettings = Extract<ValidationResult, { ok: true }>;

type InvalidSettings = Extract<ValidationResult, { ok: false }>;

type ValidationDraft = {
  dailyCount: number;
  startMinutes: number | null;
  endMinutes: number | null;
  title: string;
  message: string;
  firstError: string;
};

type AppState = {
  enabled: boolean;
  timeoutIds: ReturnType<typeof setTimeout>[];
  rescheduleTimeoutId: ReturnType<typeof setTimeout> | null;
  audioContext: AudioContext | null;
};

type AudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };

type ReminderNotificationOptions = NotificationOptions & {
  renotify: boolean;
};

function queryElement<T extends Element>(selector: string, constructor: { new (): T }): T {
  const element = document.querySelector(selector);
  if (!(element instanceof constructor)) {
    throw new Error(`Missing element: ${selector}`);
  }

  return element;
}

const elements = {
  toggle: queryElement("#notification-toggle", HTMLButtonElement),
  switchState: queryElement("#switch-state", HTMLSpanElement),
  dailyCount: queryElement("#daily-count", HTMLInputElement),
  dailyCountError: queryElement("#daily-count-error", HTMLParagraphElement),
  startTime: queryElement("#start-time", HTMLInputElement),
  endTime: queryElement("#end-time", HTMLInputElement),
  timeError: queryElement("#time-error", HTMLParagraphElement),
  title: queryElement("#title", HTMLInputElement),
  titleCount: queryElement("#title-count", HTMLSpanElement),
  titleError: queryElement("#title-error", HTMLParagraphElement),
  message: queryElement("#message", HTMLTextAreaElement),
  messageCount: queryElement("#message-count", HTMLSpanElement),
  messageError: queryElement("#message-error", HTMLParagraphElement),
  scheduleEmpty: queryElement("#schedule-empty", HTMLParagraphElement),
  scheduleList: queryElement("#schedule-list", HTMLUListElement),
};

const state: AppState = {
  enabled: false,
  timeoutIds: [],
  rescheduleTimeoutId: null,
  audioContext: null,
};

const defaultSettings: Settings = {
  dailyCount: "6",
  startTime: "09:00",
  endTime: "18:00",
  title: "Random alert",
  message: "Take a short break.",
};

function loadSettings(): Settings {
  try {
    return { ...defaultSettings, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") } as Settings;
  } catch {
    return { ...defaultSettings };
  }
}

function saveSettings(): void {
  const settings = {
    dailyCount: elements.dailyCount.value,
    startTime: elements.startTime.value,
    endTime: elements.endTime.value,
    title: elements.title.value,
    message: elements.message.value,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function countCharacters(text: string): number {
  return Array.from(text).length;
}

function trimToMaxCharacters(text: string, maxLength: number): string {
  return Array.from(text).slice(0, maxLength).join("");
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;

  return hours * 60 + minutes;
}

function dateAtMinutes(baseDate: Date, minutes: number): Date {
  const date = new Date(baseDate);
  date.setHours(0, minutes, 0, 0);
  return date;
}

function formatTime(date: Date): string {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function createAudioContext(): AudioContext | null {
  const AudioContextClass = window.AudioContext || (window as AudioWindow).webkitAudioContext;
  if (!AudioContextClass) {
    return null;
  }

  return new AudioContextClass();
}

async function prepareNotificationSound(): Promise<boolean> {
  if (state.audioContext === null) {
    state.audioContext = createAudioContext();
  }

  if (state.audioContext?.state === "suspended") {
    try {
      await state.audioContext.resume();
    } catch {
      return false;
    }
  }

  return state.audioContext !== null && state.audioContext.state === "running";
}

function playTone(frequency: number, startTime: number, duration: number): void {
  if (state.audioContext === null) {
    return;
  }

  const oscillator = state.audioContext.createOscillator();
  const gain = state.audioContext.createGain();

  oscillator.type = "sine";
  oscillator.frequency.value = frequency;

  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(0.12, startTime + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  oscillator.connect(gain);
  gain.connect(state.audioContext.destination);

  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

function playNotificationSound(): void {
  if (state.audioContext?.state !== "running") {
    return;
  }

  const now = state.audioContext.currentTime;

  playTone(660, now, 0.15);
  playTone(880, now + 0.13, 0.25);
}

function positionErrorPopover(popover: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  const gap = 8;
  const viewportPadding = 12;
  const maxWidth = Math.min(544, window.innerWidth - viewportPadding * 2);
  popover.style.maxWidth = `${maxWidth}px`;

  const popoverWidth = popover.offsetWidth;
  const left = Math.min(
    Math.max(rect.left, viewportPadding),
    window.innerWidth - popoverWidth - viewportPadding,
  );
  const topSpace = rect.top - gap;
  const top = topSpace >= popover.offsetHeight ? rect.top - popover.offsetHeight - gap : rect.bottom + gap;
  const tailLeft = rect.left + rect.width / 2 - left;

  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
  popover.style.setProperty(
    "--popover-tail-left",
    `${Math.min(Math.max(tailLeft, 14), popoverWidth - 14)}px`,
  );
  popover.classList.toggle("is-below", top > rect.top);
}

function hideErrorPopover(popover: HTMLElement): void {
  popover.textContent = "";

  if (popover.matches(":popover-open")) {
    popover.hidePopover();
  }
}

function showErrorPopover(popover: HTMLElement, anchor: HTMLElement, message: string): void {
  popover.textContent = message;

  if (!popover.matches(":popover-open")) {
    popover.showPopover();
  }

  positionErrorPopover(popover, anchor);
}

function clearFieldErrors(): void {
  hideErrorPopover(elements.dailyCountError);
  hideErrorPopover(elements.timeError);
  hideErrorPopover(elements.titleError);
  hideErrorPopover(elements.messageError);
}

function updateOpenErrorPopovers(): void {
  [
    [elements.dailyCountError, elements.dailyCount],
    [elements.timeError, elements.endTime],
    [elements.titleError, elements.title],
    [elements.messageError, elements.message],
  ].forEach(([popover, anchor]) => {
    if (popover.matches(":popover-open")) {
      positionErrorPopover(popover, anchor);
    }
  });
}

function setScheduledTimes(times: Date[]): void {
  elements.scheduleList.replaceChildren();
  elements.scheduleEmpty.hidden = times.length > 0;

  times.forEach((time) => {
    const item = document.createElement("li");
    item.textContent = formatTime(time);
    elements.scheduleList.append(item);
  });
}

function setEnabled(enabled: boolean): void {
  state.enabled = enabled;
  elements.toggle.setAttribute("aria-checked", String(enabled));
  elements.switchState.textContent = enabled ? "On" : "Off";
}

function clearScheduledNotifications(): void {
  state.timeoutIds.forEach((id) => clearTimeout(id));
  state.timeoutIds = [];
  setScheduledTimes([]);

  if (state.rescheduleTimeoutId !== null) {
    clearTimeout(state.rescheduleTimeoutId);
    state.rescheduleTimeoutId = null;
  }
}

function validateSettings(): ValidationResult {
  clearFieldErrors();

  const errors = [];
  const dailyCount = Number(elements.dailyCount.value);
  const isValidDailyCount = Number.isInteger(dailyCount) && dailyCount >= 1 && dailyCount <= 20;
  const startMinutes = timeToMinutes(elements.startTime.value);
  const endMinutes = timeToMinutes(elements.endTime.value);
  const titleLength = countCharacters(elements.title.value);
  const messageLength = countCharacters(elements.message.value);

  if (!isValidDailyCount) {
    const message = "Enter a whole number from 1 to 20.";
    showErrorPopover(elements.dailyCountError, elements.dailyCount, message);
    errors.push(message);
  }

  if (startMinutes === null || endMinutes === null) {
    const message = "Enter both start and end times.";
    showErrorPopover(elements.timeError, elements.endTime, message);
    errors.push(message);
  } else if (startMinutes >= endMinutes) {
    const message = "Start time must be before end time. Overnight times are not supported.";
    showErrorPopover(elements.timeError, elements.endTime, message);
    errors.push(message);
  } else if (isValidDailyCount) {
    const windowMs = (endMinutes - startMinutes) * 60 * 1000;
    const maxCount = getMaxNotificationCount(windowMs, HARD_MIN_NOTIFICATION_GAP_MS);

    if (dailyCount > maxCount) {
      const message = `Use ${maxCount} alerts or less to keep 3 minutes between alerts.`;
      showErrorPopover(elements.dailyCountError, elements.dailyCount, message);
      errors.push(message);
    }
  }

  if (titleLength < 1) {
    const message = "Enter an alert title.";
    showErrorPopover(elements.titleError, elements.title, message);
    errors.push(message);
  } else if (titleLength > MAX_TITLE_LENGTH) {
    const message = "Use 100 characters or less.";
    showErrorPopover(elements.titleError, elements.title, message);
    errors.push(message);
  }

  if (messageLength < 1) {
    const message = "Enter at least 1 character.";
    showErrorPopover(elements.messageError, elements.message, message);
    errors.push(message);
  } else if (messageLength > MAX_MESSAGE_LENGTH) {
    const message = "Use 100 characters or less.";
    showErrorPopover(elements.messageError, elements.message, message);
    errors.push(message);
  }

  const result: ValidationDraft = {
    dailyCount,
    startMinutes,
    endMinutes,
    title: elements.title.value,
    message: elements.message.value,
    firstError: errors[0] || "",
  };

  if (errors.length === 0 && startMinutes !== null && endMinutes !== null) {
    return {
      ...result,
      ok: true,
      startMinutes,
      endMinutes,
      firstError: "",
    };
  }

  return {
    ...result,
    ok: false,
  } as InvalidSettings;
}

function getNotificationPermissionState(): NotificationPermission | "unsupported" | "insecure" {
  if (!("Notification" in window)) {
    return "unsupported";
  }

  if (!window.isSecureContext) {
    return "insecure";
  }

  return Notification.permission;
}

async function ensureNotificationPermission(): Promise<{ ok: true } | { ok: false; message: string }> {
  const permission = getNotificationPermissionState();

  if (permission === "unsupported") {
    return { ok: false, message: "This browser does not support notifications." };
  }

  if (permission === "insecure") {
    return { ok: false, message: "Use HTTPS or localhost to use notifications." };
  }

  if (permission === "granted") {
    return { ok: true };
  }

  if (permission === "denied") {
    return { ok: false, message: "Notifications are blocked. Check your browser settings." };
  }

  const requested = await Notification.requestPermission();
  if (requested === "granted") {
    return { ok: true };
  }

  return { ok: false, message: "Notifications were not allowed." };
}

function showReminder(title: string, message: string): void {
  if (getNotificationPermissionState() !== "granted") {
    return;
  }

  const options: ReminderNotificationOptions = {
    body: message,
    tag: "random-timer-reminder",
    renotify: true,
  };

  new Notification(title, options);
  playNotificationSound();
}

function calculateWindow(validation: ValidSettings, now: Date): { start: Date; end: Date } {
  let start = dateAtMinutes(now, validation.startMinutes);
  let end = dateAtMinutes(now, validation.endMinutes);

  if (now >= end) {
    start = new Date(start.getTime() + DAY_MS);
    end = new Date(end.getTime() + DAY_MS);
  }

  return { start, end };
}

function calculateNotificationCount(
  validation: ValidSettings,
  now: Date,
  start: Date,
  end: Date,
): number {
  const remainingMs = Math.max(0, end.getTime() - now.getTime());
  const maxCount = getMaxNotificationCount(remainingMs, HARD_MIN_NOTIFICATION_GAP_MS);

  if (now <= start) {
    return Math.min(validation.dailyCount, maxCount);
  }

  const totalWindowMs = end.getTime() - start.getTime();
  const proratedCount = Math.ceil(validation.dailyCount * (remainingMs / totalWindowMs));
  return Math.max(1, Math.min(validation.dailyCount, proratedCount, maxCount));
}

function scheduleNextDay(validation: ValidSettings, end: Date): void {
  const delay = Math.max(0, end.getTime() - Date.now()) + 1000;
  state.rescheduleTimeoutId = setTimeout(() => {
    if (state.enabled) {
      scheduleNotifications();
    }
  }, delay);
}

function scheduleNotifications(): void {
  clearScheduledNotifications();

  const validation = validateSettings();
  if (!validation.ok) {
    setEnabled(false);
    return;
  }

  const now = new Date();
  const { start, end } = calculateWindow(validation, now);
  const earliest = now < start ? start : now;
  const count = calculateNotificationCount(validation, now, start, end);
  const durationMs = end.getTime() - earliest.getTime();

  if (durationMs <= 0) {
    scheduleNextDay(validation, end);
    return;
  }

  const offsets = createNotificationOffsets(count, durationMs);
  const scheduledTimes = offsets.map((offset) => new Date(earliest.getTime() + offset));

  state.timeoutIds = scheduledTimes.map((time) =>
    setTimeout(() => showReminder(validation.title, validation.message), time.getTime() - now.getTime()),
  );
  setScheduledTimes(scheduledTimes);

  scheduleNextDay(validation, end);

}

async function enableNotifications(): Promise<void> {
  const validation = validateSettings();
  if (!validation.ok) {
    setEnabled(false);
    return;
  }

  await prepareNotificationSound();

  const permission = await ensureNotificationPermission();
  if (!permission.ok) {
    setEnabled(false);
    return;
  }

  setEnabled(true);
  scheduleNotifications();
}

function disableNotifications(): void {
  clearScheduledNotifications();
  setEnabled(false);
}

function updateTextFieldCount(
  field: HTMLInputElement | HTMLTextAreaElement,
  counter: HTMLSpanElement,
  maxLength: number,
): void {
  const currentValue = field.value;
  const trimmedValue = trimToMaxCharacters(currentValue, maxLength);

  if (trimmedValue !== currentValue) {
    field.value = trimmedValue;
  }

  counter.textContent = `${countCharacters(field.value)} / ${maxLength}`;
}

function updateTextCounts(): void {
  updateTextFieldCount(elements.title, elements.titleCount, MAX_TITLE_LENGTH);
  updateTextFieldCount(elements.message, elements.messageCount, MAX_MESSAGE_LENGTH);
}

function handleSettingsInput(): void {
  updateTextCounts();
  saveSettings();

  if (state.enabled) {
    scheduleNotifications();
  } else {
    validateSettings();
  }
}

function restoreSettings(): void {
  const settings = loadSettings();
  elements.dailyCount.value = settings.dailyCount;
  elements.startTime.value = settings.startTime;
  elements.endTime.value = settings.endTime;
  elements.title.value = trimToMaxCharacters(settings.title, MAX_TITLE_LENGTH);
  elements.message.value = trimToMaxCharacters(settings.message, MAX_MESSAGE_LENGTH);
  updateTextCounts();
  validateSettings();
}

elements.toggle.addEventListener("click", () => {
  if (state.enabled) {
    disableNotifications();
  } else {
    enableNotifications();
  }
});

[elements.dailyCount, elements.startTime, elements.endTime, elements.title, elements.message].forEach((element) => {
  element.addEventListener("input", handleSettingsInput);
  element.addEventListener("change", handleSettingsInput);
});

window.addEventListener("resize", updateOpenErrorPopovers);
window.addEventListener("scroll", updateOpenErrorPopovers, true);

restoreSettings();
