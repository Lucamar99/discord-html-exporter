import { before, after } from "@vendetta/patcher";
import { findByProps, findByName } from "@vendetta/metro";
import { React, ReactNative } from "@vendetta/metro/common";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";
import { getAssetIDByName } from "@vendetta/ui/assets";

const { FormRow } = Forms;
const TokenModule = findByProps("getToken");
const ActionSheet = findByProps("openLazy", "hideActionSheet");
const ChannelStore = findByProps("getChannel", "getDMFromUserId");

let unpatchActionSheet;
let isExporting = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildHtml(messages, channelName) {
  const rows = messages.reverse().map((m) => {
    const date = new Date(m.timestamp).toLocaleString("it-IT");
    const author = m.author?.global_name || m.author?.username || "Utente";
    const content = (m.content || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br>");
    const attachments = (m.attachments || [])
      .map((a) => `<br><a href="${a.url}" target="_blank">[Allegato: ${a.filename}]</a>`)
      .join("");

    return `
      <div class="msg">
        <div class="meta"><strong>${author}</strong> <span>${date}</span></div>
        <div class="body">${content}${attachments}</div>
      </div>`;
  }).join("");

  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<title>Export - ${channelName}</title>
<style>
  body { background: #313338; color: #dbdee1; font-family: sans-serif; padding: 20px; max-width: 900px; margin: auto; }
  h1 { color: #ffffff; border-bottom: 1px solid #3f4147; padding-bottom: 10px; }
  .msg { padding: 10px 0; border-bottom: 1px solid #2b2d31; }
  .meta { font-size: 0.85em; color: #949ba4; margin-bottom: 4px; }
  .meta strong { color: #f2f3f5; font-size: 1.05em; margin-right: 8px; }
  .body { line-height: 1.4; word-wrap: break-word; }
  a { color: #00a8fc; }
</style>
</head>
<body>
  <h1>Chat: ${channelName} (${messages.length} messaggi)</h1>
  ${rows}
</body>
</html>`;
}

async function exportChannelToHtml(channel) {
  if (isExporting) {
    showToast("Esportazione già in corso, attendi...", getAssetIDByName("Small"));
    return;
  }

  isExporting = true;
  const channelId = channel.id;
  const channelName = channel.name || "Chat_Privata";
  const token = TokenModule.getToken();

  showToast(`Avvio download: ${channelName}...`, getAssetIDByName("ic_download_24px"));

  let allMessages = [];
  let lastId = null;

  try {
    while (true) {
      const url = `https://discord.com/api/v9/channels/${channelId}/messages?limit=100${lastId ? `&before=${lastId}` : ""}`;
      const res = await fetch(url, {
        headers: { Authorization: token }
      });

      if (res.status === 429) {
        const retry = await res.json();
        await sleep((retry.retry_after || 2) * 1000);
        continue;
      }

      if (!res.ok) throw new Error(`Errore API: ${res.status}`);

      const batch = await res.json();
      if (!batch || batch.length === 0) break;

      allMessages.push(...batch);
      lastId = batch[batch.length - 1].id;

      if (allMessages.length % 500 === 0) {
        showToast(`Scaricati ${allMessages.length} messaggi...`);
      }

      await sleep(1200);
    }

    const htmlContent = buildHtml(allMessages, channelName);

    await ReactNative.Share.share({
      title: `chat_${channelName}.html`,
      message: htmlContent
    });

    showToast(`Completato! ${allMessages.length} messaggi estratti.`, getAssetIDByName("Check"));
  } catch (err) {
    showToast(`Errore: ${err.message}`, getAssetIDByName("Small"));
  } finally {
    isExporting = false;
  }
}

export default {
  onLoad() {
    unpatchActionSheet = before("openLazy", ActionSheet, ([component, key, msg]) => {
      const channel = msg?.channel || (msg?.channelId ? ChannelStore.getChannel(msg.channelId) : null);
      if (!channel) return;

      // Intercetta i menu contestuali dei canali e dei messaggi diretti
      if (key?.includes("ChannelLongPress") || key?.includes("UserProfile") || key?.includes("Channel")) {
        component.then((instance) => {
          const unpatchRender = after("default", instance, (_, res) => {
            React.useEffect(() => () => unpatchRender(), []);

            const children = res?.props?.children?.props?.children;
            if (!Array.isArray(children)) return;

            // Evita duplicati se il menu viene riaperto
            if (children.some((c) => c?.key === "export-html-btn")) return;

            children.unshift(
              React.createElement(FormRow, {
                key: "export-html-btn",
                label: "Scarica chat in HTML",
                subLabel: "Esporta tutta la cronologia messaggi",
                leading: React.createElement(FormRow.Icon, {
                  source: getAssetIDByName("ic_download_24px")
                }),
                onPress: () => {
                  ActionSheet.hideActionSheet();
                  exportChannelToHtml(channel);
                }
              })
            );
          });
        });
      }
    });
  },
  onUnload() {
    if (unpatchActionSheet) unpatchActionSheet();
  }
};
