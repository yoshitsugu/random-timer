const STORAGE_KEY = "random-timer-settings";
const MAX_MESSAGE_LENGTH = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const HARD_MIN_NOTIFICATION_GAP_MS = 3 * 60 * 1000;
const PREFERRED_NOTIFICATION_GAP_MS = 10 * 60 * 1000;

const elements = {
  toggle: document.querySelector("#notification-toggle"),
  switchState: document.querySelector("#switch-state"),
  dailyCount: document.querySelector("#daily-count"),
  dailyCountError: document.querySelector("#daily-count-error"),
  startTime: document.querySelector("#start-time"),
  endTime: document.querySelector("#end-time"),
  timeError: document.querySelector("#time-error"),
  message: document.querySelector("#message"),
  messageCount: document.querySelector("#message-count"),
  messageError: document.querySelector("#message-error"),
  scheduleEmpty: document.querySelector("#schedule-empty"),
  scheduleList: document.querySelector("#schedule-list"),
};

const state = {
  enabled: false,
  timeoutIds: [],
  rescheduleTimeoutId: null,
  audioContext: null,
};

const defaultSettings = {
  dailyCount: "6",
  startTime: "09:00",
  endTime: "18:00",
  message: "歯の力を抜いて、顎と肩をゆるめる",
};

function loadSettings() {
  try {
    return { ...defaultSettings, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") };
  } catch {
    return { ...defaultSettings };
  }
}

function saveSettings() {
  const settings = {
    dailyCount: elements.dailyCount.value,
    startTime: elements.startTime.value,
    endTime: elements.endTime.value,
    message: elements.message.value,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function countCharacters(text) {
  return Array.from(text).length;
}

function trimToMaxCharacters(text) {
  return Array.from(text).slice(0, MAX_MESSAGE_LENGTH).join("");
}

function timeToMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;

  return hours * 60 + minutes;
}

function dateAtMinutes(baseDate, minutes) {
  const date = new Date(baseDate);
  date.setHours(0, minutes, 0, 0);
  return date;
}

function formatTime(date) {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function createAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    return null;
  }

  return new AudioContextClass();
}

async function prepareNotificationSound() {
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

function playTone(frequency, startTime, duration) {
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

function playNotificationSound() {
  if (state.audioContext?.state !== "running") {
    return;
  }

  const now = state.audioContext.currentTime;

  playTone(660, now, 0.15);
  playTone(880, now + 0.13, 0.25);
}

function positionErrorPopover(popover, anchor) {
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

function hideErrorPopover(popover) {
  popover.textContent = "";

  if (popover.matches(":popover-open")) {
    popover.hidePopover();
  }
}

function showErrorPopover(popover, anchor, message) {
  popover.textContent = message;

  if (!popover.matches(":popover-open")) {
    popover.showPopover();
  }

  positionErrorPopover(popover, anchor);
}

function clearFieldErrors() {
  hideErrorPopover(elements.dailyCountError);
  hideErrorPopover(elements.timeError);
  hideErrorPopover(elements.messageError);
}

function updateOpenErrorPopovers() {
  [
    [elements.dailyCountError, elements.dailyCount],
    [elements.timeError, elements.endTime],
    [elements.messageError, elements.message],
  ].forEach(([popover, anchor]) => {
    if (popover.matches(":popover-open")) {
      positionErrorPopover(popover, anchor);
    }
  });
}

function setScheduledTimes(times) {
  elements.scheduleList.replaceChildren();
  elements.scheduleEmpty.hidden = times.length > 0;

  times.forEach((time) => {
    const item = document.createElement("li");
    item.textContent = formatTime(time);
    elements.scheduleList.append(item);
  });
}

function setEnabled(enabled) {
  state.enabled = enabled;
  elements.toggle.setAttribute("aria-checked", String(enabled));
  elements.switchState.textContent = enabled ? "オン" : "オフ";
}

function clearScheduledNotifications() {
  state.timeoutIds.forEach((id) => clearTimeout(id));
  state.timeoutIds = [];
  setScheduledTimes([]);

  if (state.rescheduleTimeoutId !== null) {
    clearTimeout(state.rescheduleTimeoutId);
    state.rescheduleTimeoutId = null;
  }
}

function validateSettings() {
  clearFieldErrors();

  const errors = [];
  const dailyCount = Number(elements.dailyCount.value);
  const isValidDailyCount = Number.isInteger(dailyCount) && dailyCount >= 1 && dailyCount <= 20;
  const startMinutes = timeToMinutes(elements.startTime.value);
  const endMinutes = timeToMinutes(elements.endTime.value);
  const messageLength = countCharacters(elements.message.value);

  if (!isValidDailyCount) {
    const message = "1から20までの整数を入力してください。";
    showErrorPopover(elements.dailyCountError, elements.dailyCount, message);
    errors.push(message);
  }

  if (startMinutes === null || endMinutes === null) {
    const message = "開始時刻と終了時刻を入力してください。";
    showErrorPopover(elements.timeError, elements.endTime, message);
    errors.push(message);
  } else if (startMinutes >= endMinutes) {
    const message = "開始時刻は終了時刻より前にしてください。深夜帯の指定には対応していません。";
    showErrorPopover(elements.timeError, elements.endTime, message);
    errors.push(message);
  } else if (isValidDailyCount) {
    const windowMs = (endMinutes - startMinutes) * 60 * 1000;
    const maxCount = getMaxNotificationCount(windowMs, HARD_MIN_NOTIFICATION_GAP_MS);

    if (dailyCount > maxCount) {
      const message = `この時間帯では3分以上の間隔を保てません。${maxCount}回以下にしてください。`;
      showErrorPopover(elements.dailyCountError, elements.dailyCount, message);
      errors.push(message);
    }
  }

  if (messageLength < 1) {
    const message = "通知内容を1文字以上入力してください。";
    showErrorPopover(elements.messageError, elements.message, message);
    errors.push(message);
  } else if (messageLength > MAX_MESSAGE_LENGTH) {
    const message = "通知内容は100文字以内にしてください。";
    showErrorPopover(elements.messageError, elements.message, message);
    errors.push(message);
  }

  return {
    ok: errors.length === 0,
    dailyCount,
    startMinutes,
    endMinutes,
    message: elements.message.value,
    firstError: errors[0] || "",
  };
}

function getNotificationPermissionState() {
  if (!("Notification" in window)) {
    return "unsupported";
  }

  if (!window.isSecureContext) {
    return "insecure";
  }

  return Notification.permission;
}

async function ensureNotificationPermission() {
  const permission = getNotificationPermissionState();

  if (permission === "unsupported") {
    return { ok: false, message: "このブラウザは通知に対応していません。" };
  }

  if (permission === "insecure") {
    return { ok: false, message: "通知を使うにはHTTPSまたはlocalhostで開いてください。" };
  }

  if (permission === "granted") {
    return { ok: true };
  }

  if (permission === "denied") {
    return { ok: false, message: "通知権限が拒否されています。ブラウザ設定を確認してください。" };
  }

  const requested = await Notification.requestPermission();
  if (requested === "granted") {
    return { ok: true };
  }

  return { ok: false, message: "通知権限が許可されませんでした。" };
}

function showReminder(message) {
  if (getNotificationPermissionState() !== "granted") {
    return;
  }

  new Notification("ランダム通知", {
    body: message,
    tag: "random-timer-reminder",
    renotify: true,
  });
  playNotificationSound();
}

function calculateWindow(validation, now) {
  let start = dateAtMinutes(now, validation.startMinutes);
  let end = dateAtMinutes(now, validation.endMinutes);

  if (now >= end) {
    start = new Date(start.getTime() + DAY_MS);
    end = new Date(end.getTime() + DAY_MS);
  }

  return { start, end };
}

function calculateNotificationCount(validation, now, start, end) {
  const remainingMs = Math.max(0, end.getTime() - now.getTime());
  const maxCount = getMaxNotificationCount(remainingMs, HARD_MIN_NOTIFICATION_GAP_MS);

  if (now <= start) {
    return Math.min(validation.dailyCount, maxCount);
  }

  const totalWindowMs = end.getTime() - start.getTime();
  const proratedCount = Math.ceil(validation.dailyCount * (remainingMs / totalWindowMs));
  return Math.max(1, Math.min(validation.dailyCount, proratedCount, maxCount));
}

function createRandomOffsets(count, durationMs) {
  return Array.from({ length: count }, () => Math.floor(Math.random() * durationMs)).sort(
    (a, b) => a - b,
  );
}

function getMaxNotificationCount(durationMs, gapMs) {
  return Math.floor(durationMs / gapMs) + 1;
}

function createSpacedOffsets(count, durationMs, gapMs) {
  const flexibleDurationMs = durationMs - (count - 1) * gapMs;
  return createRandomOffsets(count, flexibleDurationMs).map(
    (offset, index) => offset + index * gapMs,
  );
}

function createNotificationOffsets(count, durationMs) {
  if (durationMs >= (count - 1) * PREFERRED_NOTIFICATION_GAP_MS) {
    return createSpacedOffsets(count, durationMs, PREFERRED_NOTIFICATION_GAP_MS);
  }

  if (durationMs >= (count - 1) * HARD_MIN_NOTIFICATION_GAP_MS) {
    return createSpacedOffsets(count, durationMs, HARD_MIN_NOTIFICATION_GAP_MS);
  }

  return [];
}

function scheduleNextDay(validation, end) {
  const delay = Math.max(0, end.getTime() - Date.now()) + 1000;
  state.rescheduleTimeoutId = setTimeout(() => {
    if (state.enabled) {
      scheduleNotifications();
    }
  }, delay);
}

function scheduleNotifications() {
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
    setTimeout(() => showReminder(validation.message), time.getTime() - now.getTime()),
  );
  setScheduledTimes(scheduledTimes);

  scheduleNextDay(validation, end);

}

async function enableNotifications() {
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

function disableNotifications() {
  clearScheduledNotifications();
  setEnabled(false);
}

function updateMessageCount() {
  const currentValue = elements.message.value;
  const trimmedValue = trimToMaxCharacters(currentValue);

  if (trimmedValue !== currentValue) {
    elements.message.value = trimmedValue;
  }

  elements.messageCount.textContent = `${countCharacters(elements.message.value)} / ${MAX_MESSAGE_LENGTH}`;
}

function handleSettingsInput() {
  updateMessageCount();
  saveSettings();

  if (state.enabled) {
    scheduleNotifications();
  } else {
    validateSettings();
  }
}

function restoreSettings() {
  const settings = loadSettings();
  elements.dailyCount.value = settings.dailyCount;
  elements.startTime.value = settings.startTime;
  elements.endTime.value = settings.endTime;
  elements.message.value = trimToMaxCharacters(settings.message);
  updateMessageCount();
  validateSettings();
}

elements.toggle.addEventListener("click", () => {
  if (state.enabled) {
    disableNotifications();
  } else {
    enableNotifications();
  }
});

[elements.dailyCount, elements.startTime, elements.endTime, elements.message].forEach((element) => {
  element.addEventListener("input", handleSettingsInput);
  element.addEventListener("change", handleSettingsInput);
});

window.addEventListener("resize", updateOpenErrorPopovers);
window.addEventListener("scroll", updateOpenErrorPopovers, true);

restoreSettings();
