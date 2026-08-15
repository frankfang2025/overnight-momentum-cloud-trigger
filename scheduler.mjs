const siteUrl = process.env.SITE_URL;
const schedulerSecret = process.env.SCHEDULER_SECRET;
const sitesBypassToken = process.env.SITES_BYPASS_TOKEN;
const mode = process.argv[2] || "health";
const deliveryOffsetSeconds = Number(process.env.DELIVERY_OFFSET_SECONDS || "0");

if (!siteUrl || !schedulerSecret || !sitesBypassToken) {
  throw new Error("Missing SITE_URL, SCHEDULER_SECRET or SITES_BYPASS_TOKEN");
}

const runId = process.env.GITHUB_RUN_ID || `local-${Date.now()}`;
const attempt = process.env.GITHUB_RUN_ATTEMPT || "1";
const lane = process.env.SCHEDULER_LANE || "manual";

function utcTarget(hour, minute, dayOffset = 0) {
  const now = new Date();
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + dayOffset,
    hour,
    minute,
    0,
  ));
}

function withDeliveryOffset(target) {
  return new Date(target.getTime() + deliveryOffsetSeconds * 1_000);
}

async function waitUntil(target) {
  const delay = target.getTime() - Date.now();
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
}

async function deliver(phase, scheduledFor = new Date()) {
  const deliveryId = `${runId}:${attempt}:${lane}:${phase}:${scheduledFor.toISOString()}`;
  const response = await fetch(`${siteUrl.replace(/\/$/, "")}/api/scheduler/tick`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${schedulerSecret}`,
      "Content-Type": "application/json",
      "OAI-Sites-Authorization": `Bearer ${sitesBypassToken}`,
    },
    body: JSON.stringify({
      phase,
      deliveryId,
      scheduledFor: scheduledFor.toISOString(),
      source: "github-actions-cloud",
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (!response.ok && response.status !== 202) {
    throw new Error(`${phase} returned ${response.status}: ${text.slice(0, 500)}`);
  }
  process.stdout.write(`${phase}: ${response.status} ${text.slice(0, 500)}\n`);
}

async function runMorningExit() {
  // Jobs normally start on the previous UTC evening, but a delayed runner may
  // not start until after UTC midnight. Choose the same upcoming Shanghai
  // morning in both cases instead of accidentally waiting an extra day.
  const dayOffset = new Date().getUTCHours() >= 18 ? 1 : 0;
  const openTarget = utcTarget(1, 30, dayOffset);
  await waitUntil(withDeliveryOffset(openTarget));
  await deliver("open_check", openTarget);

  let observeDelivered = false;
  for (let minute = 31; minute <= 60; minute += 1) {
    const target = minute === 60
      ? new Date(openTarget.getTime() + 30 * 60_000)
      : new Date(openTarget.getTime() + (minute - 30) * 60_000);
    const deliveryTarget = withDeliveryOffset(target);
    const lateness = Date.now() - deliveryTarget.getTime();
    if (lateness > 90_000) continue;
    await waitUntil(deliveryTarget);
    await deliver("exit_observe", target);
    observeDelivered = true;
  }

  // A severely delayed runner still leaves an auditable missed-window tick.
  if (!observeDelivered) {
    await deliver("exit_observe", new Date(openTarget.getTime() + 30 * 60_000));
  }
}

async function runCloseScreen() {
  const signalTarget = utcTarget(6, 55);
  await waitUntil(withDeliveryOffset(signalTarget));
  await deliver("screen_signal", signalTarget);
  const buyTarget = utcTarget(6, 59);
  await waitUntil(withDeliveryOffset(buyTarget));
  await deliver("screen_buy", buyTarget);
}

if (mode === "morning" || mode === "morning_next") await runMorningExit();
else if (mode === "close") await runCloseScreen();
else await deliver("health", new Date());
