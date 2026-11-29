require('./env'); // يقرأ .env
const { Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits, Options, MessageFlags } = require('discord.js');

/* تقليل استهلاك الذاكرة: ما نخزّن إلا اللي يحتاجه البوت فعلاً */
const LEAN = {
  makeCache: Options.cacheWithLimits({ MessageManager: 0, GuildEmojiManager: 0, GuildStickerManager: 0, StageInstanceManager: 0, GuildScheduledEventManager: 0, GuildInviteManager: 0, GuildBanManager: 0, PresenceManager: 0, GuildMemberManager: { maxSize: 100, keepOverLimit: m => m.id === m.client.user?.id } }),
  sweepers: { users: { interval: 3600, filter: () => u => u.id !== u.client.user?.id } },
};

const fs = require('fs');

/* حفظ مؤجّل وآمن: يجمّع الكتابات (مرة كل 3 ثواني كحد أقصى) بدل إعادة كتابة الملف كاملاً مع كل حدث، ويحفظ فوراً عند الإغلاق */
const saveLater = (() => {
  const timers = new Map(), pend = new Map();
  const flush = f => { const g = pend.get(f); if (!g) return; pend.delete(f); try { fs.writeFileSync(f + '.tmp', JSON.stringify(g())); fs.renameSync(f + '.tmp', f); } catch (e) { console.error('save failed:', e.message); } };
  process.on('exit', () => { for (const f of [...pend.keys()]) flush(f); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  return (f, get, ms = 3000) => { pend.set(f, get); if (!timers.has(f)) timers.set(f, setTimeout(() => { timers.delete(f); flush(f); }, ms).unref()); };
})();

const DB = 'starboard.json';
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, 'utf8')) : { cfg: {}, posts: {} };
const save = () => saveLater(DB, () => db);
/* لازم تفعّل Message Content Intent من Developer Portal (قسم Bot) عشان البوت يقرأ نص الرسالة */
const client = new Client({ ...LEAN,
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.MessageContent],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});
const STAR = '⭐';

const cmds = [
  new SlashCommandBuilder().setName('starboard').setDescription('إعداد لوحة النجوم').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('روم اللوحة').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addIntegerOption(o => o.setName('threshold').setDescription('عدد النجوم المطلوب (الافتراضي 3)').setMinValue(1).setMaxValue(50)),
];

async function sync(reaction) {
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.emoji.name !== STAR) return;
    const m = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
    const cfg = m.guild && db.cfg[m.guild.id]; if (!cfg || m.channelId === cfg.channel) return;
    const count = reaction.count, board = m.guild.channels.cache.get(cfg.channel), old = db.posts[m.id];
    if (!board) return;
    const head = `${STAR} **${count}** | <#${m.channelId}>`;
    if (count < cfg.threshold) {
      if (old) { await board.messages.delete(old).catch(() => {}); delete db.posts[m.id]; save(); }
      return;
    }
    if (old) return board.messages.edit(old, { content: head }).catch(() => { delete db.posts[m.id]; save(); });
    const img = m.attachments.find(a => a.contentType && a.contentType.startsWith('image/'));
    const e = new EmbedBuilder().setColor(0xffac33).setAuthor({ name: m.author.username, iconURL: m.author.displayAvatarURL() })
      .setDescription((m.content || '').slice(0, 3500) + `\n\n[الذهاب للرسالة](${m.url})`).setTimestamp(m.createdAt);
    if (img) e.setImage(img.url);
    const s = await board.send({ content: head, embeds: [e], allowedMentions: { parse: [] } });
    db.posts[m.id] = s.id; save();
  } catch (e) { console.log('starboard error:', e.message); }
}
client.on('messageReactionAdd', sync);
client.on('messageReactionRemove', sync);

client.on('interactionCreate', async i => {
  if (!i.isChatInputCommand()) return;
  db.cfg[i.guild.id] = { channel: i.options.getChannel('channel').id, threshold: i.options.getInteger('threshold') || 3 }; save();
  i.reply({ content: `✅ تم الإعداد: لوحة النجوم في <#${db.cfg[i.guild.id].channel}> بعد ${db.cfg[i.guild.id].threshold} ${STAR}`, flags: MessageFlags.Ephemeral });
});

client.once('ready', async () => {
  await new REST().setToken(process.env.DISCORD_TOKEN).put(Routes.applicationCommands(client.user.id), { body: cmds.map(c => c.toJSON()) });
  console.log('Ready:', client.user.tag);
});
client.login(process.env.DISCORD_TOKEN);
