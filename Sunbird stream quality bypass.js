// @description EXPERIMENTAL: makes Phoenix see full Nitro and a Tier 3 boost level, the inputs Vencord's stream quality bypass unlocks
// @version 0.2.0
// @author Prefix
// @warning Client-side only and untested on-device. Also makes other plugins (like FakeNitro) believe you have Nitro.
// @permissions gateway discord hooks

const { gateway } = phoenix;

const settings = phoenix.settings.define({
  spoofNitro: {
    type: "switch",
    title: "Report full Nitro",
    description: "Sets your premium_type to 2 (Nitro) wherever Phoenix receives your account",
    default: true,
  },
  spoofBoostTier: {
    type: "switch",
    title: "Report Tier 3 boost on servers",
    description: "Sets premium_tier to 3 on servers, like Vencord removing the guildPremiumTier requirement",
    default: true,
  },
  unlockIds: {
    type: "text",
    title: "Unlock UI ids",
    description: "Comma-separated accessibility id prefixes to force enabled and visible (find them with the scan below)",
    default: "",
    onChange: (value) => applyUnlocks(value),
  },
  scan: {
    type: "button",
    title: "Scan UI ids (60 s)",
    description: "Press, then open the stream quality settings. The ids seen are listed afterwards",
    onPress: () => scan(),
  },
});

const NITRO = 2;
const TIER_3 = 3;
let logged = false;

const patchUser = (user) => {
  if (!settings.spoofNitro || !user || typeof user !== "object") return false;
  if (user.premium_type === NITRO) return false;
  user.premium_type = NITRO;
  if (!logged) {
    logged = true;
    phoenix.log.info("spoofing premium_type = 2");
  }
  return true;
};

const patchGuild = (guild) => {
  if (!settings.spoofBoostTier || !guild || typeof guild !== "object") return false;
  if ((guild.premium_tier ?? 0) >= TIER_3) return false;
  guild.premium_tier = TIER_3;
  return true;
};

// Your account, as it arrives over the gateway.
if (gateway.userUpdate) {
  phoenix.hook(gateway.userUpdate, { before: (user) => void patchUser(user) });
}

// READY skips the event registry, so its `after` hook may run before Phoenix applies it.
// Mutating there is best-effort: if the tier doesn't change after a restart, that's why.
if (gateway.ready) {
  phoenix.hook(gateway.ready, { after: (ready) => void patchUser(ready?.user) });
}

// Servers as they arrive.
for (const event of [gateway.guildCreate, gateway.guildUpdate]) {
  if (event) phoenix.hook(event, { before: (guild) => void patchGuild(guild) });
}

// Your account as fetched over HTTP.
phoenix.discord.onResponse({ method: "GET", pathSuffix: "/users/@me" }, (res) => {
  if (res.status < 200 || res.status >= 300) return;
  const user = res.json();
  return patchUser(user) ? { body: user } : undefined;
});

// A single server fetched over HTTP.
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/guilds/" }, (res) => {
  if (res.status < 200 || res.status >= 300 || /^\/guilds\/\d+\/./.test(res.path)) return;
  const guild = res.json();
  return patchGuild(guild) ? { body: guild } : undefined;
});

// ---------------------------------------------------------------------------
// Unlocking quality / frame rate options
// ---------------------------------------------------------------------------
// Phoenix doesn't document its stream settings, so the options are found at runtime:
// `scan` lists the accessibility ids that appear while the settings are open, and
// `unlockIds` then force-enables the ones you name (props disabled=false, hidden=false).
// If a locked option still shows an upsell when pressed, the lock is not a prop and
// needs a hook from the Sunbird runtime.

const unlockers = [];
const applyUnlocks = (raw) => {
  while (unlockers.length) unlockers.pop()();
  const prefixes = String(raw ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  for (const prefix of prefixes) {
    try {
      unlockers.push(phoenix.ui.patchProps({ prefix }, { disabled: false, hidden: false }));
    } catch (err) {
      phoenix.log.warn(`couldn't patch "${prefix}": ${err}`);
    }
  }
  if (prefixes.length) phoenix.log.info(`unlocking ids starting with: ${prefixes.join(", ")}`);
};
applyUnlocks(settings.unlockIds);

let scanning = false;
const scan = async () => {
  if (scanning) return;
  scanning = true;
  const seen = new Map();
  const stop = phoenix.ui.onNode({ prefix: "" }, (node) => {
    if (node.accessibilityId) seen.set(node.accessibilityId, node.kind ?? "");
  });
  phoenix.ui.toast("Scanning for 60 s: open the stream quality settings now");
  await phoenix.sleep(60_000);
  stop();
  scanning = false;

  const all = [...seen.keys()].sort();
  const likely = all.filter((id) => /stream|quality|fps|frame|resolution|share|live|\d{3,4}p?\b/i.test(id));
  const shown = likely.length ? likely : all;
  phoenix.log.info(`scan saw ${all.length} ids, ${likely.length} look relevant`);
  phoenix.ui.showSheet({
    title: likely.length ? `Likely stream ids (${likely.length} of ${all.length})` : `All ids (${all.length})`,
    text: shown.length ? shown.join("\n") : "No ids seen. Was the settings screen opened during the scan?",
    monospace: true,
    options: ["Copy list"],
  }).then((i) => {
    if (i === 0) phoenix.ui.copy(shown.join(", "));
  });
};
