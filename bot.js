const { Telegraf, Markup } = require("telegraf");
const cron = require("node-cron");
const axios = require("axios");

const bot = new Telegraf(process.env.TELEGRAM_TOKEN);
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;

// ─── Data ───────────────────────────────────────────────────────────────────
const COMPANIES = [
  { id: 1, name: "433 Sport Ethiopian", types: ["video", "graphic"] },
  { id: 2, name: "Konjo Games",         types: ["graphic"] },
  { id: 3, name: "Masho Creative",      types: ["video", "graphic"] },
  { id: 4, name: "ECP",                 types: ["video", "graphic"] },
  { id: 5, name: "Wub Games",           types: ["graphic"] },
  { id: 6, name: "Bright Academy",      types: ["graphic"] },
];

const MOTIVATIONS = [
  "The secret of getting ahead is getting started. — Mark Twain",
  "Hard work beats talent when talent doesn't work hard. — Tim Notke",
  "Dream big, work hard, stay focused. Your breakthrough is coming!",
  "Every morning you have two choices: sleep with your dreams or wake up and chase them.",
  "Discipline is the bridge between goals and accomplishment. — Jim Rohn",
  "Success is not final, failure is not fatal — keep going. — Churchill",
  "Don't watch the clock; do what it does. Keep going. — Sam Levenson",
  "Your work is going to fill a large part of your life. Make it great!",
  "The only way to do great work is to love what you do. — Steve Jobs",
  "Believe you can and you're halfway there. — Theodore Roosevelt",
];

let tasks = [];
let taskIdCounter = 1;
let userChats = new Set();
let aiHistory = {};

// ─── Helpers ─────────────────────────────────────────────────────────────────
function getMotivation() {
  return MOTIVATIONS[Math.floor(Math.random() * MOTIVATIONS.length)];
}

function formatTask(t) {
  const priority = t.priority === "high" ? "🔴" : t.priority === "med" ? "🟠" : "🟢";
  const done = t.done ? "✅" : "⬜";
  const type = t.type === "video" ? "🎬" : "🖼";
  const approved = t.approved === "approved" ? " ✔approved" : t.approved === "rejected" ? " ✖redo" : "";
  return `${done} ${priority} #${t.id} ${type} ${t.title}\n   📌 ${t.company} · ⏰ ${t.time}${approved}`;
}

function pendingTasks() {
  return tasks.filter(t => !t.done);
}

function overdueTasks() {
  const now = new Date();
  return tasks.filter(t => {
    if (t.done) return false;
    const [h, m] = t.time.split(":").map(Number);
    const due = new Date(); due.setHours(h, m, 0);
    return due < now;
  });
}

function tasksByCompany(companyId) {
  const co = COMPANIES.find(c => c.id === companyId);
  if (!co) return [];
  return tasks.filter(t => t.company === co.name);
}

// ─── Main Menu ───────────────────────────────────────────────────────────────
function mainMenu() {
  return Markup.keyboard([
    ["📋 My Tasks",     "➕ Add Task"],
    ["⏰ Reminders",    "📅 Schedule"],
    ["✅ Mark Done",    "🛡 Approve"],
    ["🤖 AI Assistant", "💡 Motivate Me"],
    ["📊 Summary",      "🏢 By Company"],
  ]).resize();
}

// ─── /start ──────────────────────────────────────────────────────────────────
bot.start(ctx => {
  userChats.add(ctx.chat.id);
  aiHistory[ctx.chat.id] = [];
  ctx.reply(
    `👋 Welcome to *WorkFlow Tracker*!\n\nManaging tasks for 6 companies:\n` +
    COMPANIES.map(c => `  ${c.id}. ${c.name}`).join("\n") +
    `\n\nUse the menu below to manage your daily work. 🚀`,
    { parse_mode: "Markdown", ...mainMenu() }
  );
});

// ─── Tasks list ──────────────────────────────────────────────────────────────
bot.hears("📋 My Tasks", ctx => {
  userChats.add(ctx.chat.id);
  if (!tasks.length) return ctx.reply("No tasks yet. Tap ➕ Add Task to create one!");
  const list = tasks.map(formatTask).join("\n\n");
  ctx.reply(`📋 *All Tasks:*\n\n${list}`, { parse_mode: "Markdown" });
});

// ─── Add task (guided) ───────────────────────────────────────────────────────
const addState = {};

bot.hears("➕ Add Task", ctx => {
  userChats.add(ctx.chat.id);
  addState[ctx.chat.id] = { step: "title" };
  ctx.reply("✏️ *New Task*\n\nStep 1/5 — What is the task title?", { parse_mode: "Markdown" });
});

// ─── Reminders ───────────────────────────────────────────────────────────────
bot.hears("⏰ Reminders", ctx => {
  userChats.add(ctx.chat.id);
  const pending = pendingTasks();
  const overdue = overdueTasks();
  if (!pending.length) return ctx.reply("🎉 All tasks complete! Great work!");

  let msg = "";
  if (overdue.length) {
    msg += `🔴 *OVERDUE (${overdue.length}):*\n` + overdue.map(formatTask).join("\n") + "\n\n";
  }
  const soon = pending.filter(t => {
    const now = new Date();
    const [h, m] = t.time.split(":").map(Number);
    const due = new Date(); due.setHours(h, m, 0);
    const diff = due - now;
    return diff > 0 && diff < 3600000;
  });
  if (soon.length) {
    msg += `🟠 *DUE SOON (${soon.length}):*\n` + soon.map(formatTask).join("\n") + "\n\n";
  }
  const rest = pending.filter(t => !overdue.includes(t) && !soon.includes(t));
  if (rest.length) {
    msg += `🔵 *UPCOMING (${rest.length}):*\n` + rest.map(formatTask).join("\n");
  }
  ctx.reply(msg || "No reminders right now.", { parse_mode: "Markdown" });
});

// ─── Schedule ────────────────────────────────────────────────────────────────
bot.hears("📅 Schedule", ctx => {
  userChats.add(ctx.chat.id);
  const slots = [
    { label: "🌅 Morning    08:00–11:00", s: "08:00", e: "11:00" },
    { label: "☀️ Late AM    11:00–13:00", s: "11:00", e: "13:00" },
    { label: "🌤 Afternoon  13:00–16:00", s: "13:00", e: "16:00" },
    { label: "🌆 Evening    16:00–21:00", s: "16:00", e: "21:00" },
  ];
  let msg = "📅 *Today's Schedule:*\n\n";
  slots.forEach(slot => {
    const st = tasks.filter(t => t.time >= slot.s && t.time < slot.e);
    msg += `*${slot.label}*\n`;
    msg += st.length ? st.map(t => `  ${t.done ? "✅" : "⬜"} ${t.title} (${t.company})`).join("\n") : "  — Free —";
    msg += "\n\n";
  });
  ctx.reply(msg, { parse_mode: "Markdown" });
});

// ─── Mark done ───────────────────────────────────────────────────────────────
bot.hears("✅ Mark Done", ctx => {
  userChats.add(ctx.chat.id);
  const pending = pendingTasks();
  if (!pending.length) return ctx.reply("🎉 No pending tasks!");
  const list = pending.map(t => `#${t.id} — ${t.title}`).join("\n");
  ctx.reply(`Which task is done? Reply:\n/done <number>\n\nExample: /done 3\n\n${list}`);
});

bot.command("done", ctx => {
  const id = parseInt(ctx.message.text.split(" ")[1]);
  const t = tasks.find(t => t.id === id);
  if (!t) return ctx.reply("Task not found. Check the number.");
  t.done = true;
  t.approved = "approved";
  ctx.reply(`✅ Task #${id} marked as done!\n"${t.title}"`);
});

// ─── Approve ─────────────────────────────────────────────────────────────────
bot.hears("🛡 Approve", ctx => {
  userChats.add(ctx.chat.id);
  const pending = tasks.filter(t => t.approved === "pending");
  if (!pending.length) return ctx.reply("No tasks waiting for approval.");
  const list = pending.map(t => `#${t.id} — ${t.title} (${t.company})`).join("\n");
  ctx.reply(`Tasks pending approval:\n${list}\n\nTo approve: /approve 3\nTo reject:  /reject 3`);
});

bot.command("approve", ctx => {
  const id = parseInt(ctx.message.text.split(" ")[1]);
  const t = tasks.find(t => t.id === id);
  if (!t) return ctx.reply("Task not found.");
  t.approved = "approved";
  ctx.reply(`✔️ Task #${id} approved!\n"${t.title}"`);
});

bot.command("reject", ctx => {
  const id = parseInt(ctx.message.text.split(" ")[1]);
  const t = tasks.find(t => t.id === id);
  if (!t) return ctx.reply("Task not found.");
  t.approved = "rejected";
  ctx.reply(`✖️ Task #${id} sent back for redo.\n"${t.title}"`);
});

// ─── Summary ─────────────────────────────────────────────────────────────────
bot.hears("📊 Summary", ctx => {
  userChats.add(ctx.chat.id);
  const total = tasks.length;
  const done = tasks.filter(t => t.done).length;
  const pending = total - done;
  const overdue = overdueTasks().length;
  const approved = tasks.filter(t => t.approved === "approved").length;
  ctx.reply(
    `📊 *Today's Summary*\n\n` +
    `📝 Total tasks:   ${total}\n` +
    `✅ Done:          ${done}\n` +
    `⏳ Pending:       ${pending}\n` +
    `🔴 Overdue:       ${overdue}\n` +
    `✔️ Approved:      ${approved}\n\n` +
    `Progress: ${total ? Math.round((done / total) * 100) : 0}% complete`,
    { parse_mode: "Markdown" }
  );
});

// ─── By Company ──────────────────────────────────────────────────────────────
bot.hears("🏢 By Company", ctx => {
  userChats.add(ctx.chat.id);
  let msg = "🏢 *Tasks by Company:*\n\n";
  COMPANIES.forEach(co => {
    const ct = tasksByCompany(co.id);
    const done = ct.filter(t => t.done).length;
    msg += `*${co.id}. ${co.name}*\n`;
    msg += ct.length ? `  ${done}/${ct.length} done\n` + ct.map(t => `  ${t.done ? "✅" : "⬜"} ${t.title}`).join("\n") : "  No tasks";
    msg += "\n\n";
  });
  ctx.reply(msg, { parse_mode: "Markdown" });
});

// ─── Motivation ──────────────────────────────────────────────────────────────
bot.hears("💡 Motivate Me", ctx => {
  userChats.add(ctx.chat.id);
  ctx.reply(`💡 *Daily Motivation*\n\n"${getMotivation()}"`, { parse_mode: "Markdown" });
});

// ─── AI Assistant ────────────────────────────────────────────────────────────
bot.hears("🤖 AI Assistant", ctx => {
  userChats.add(ctx.chat.id);
  aiHistory[ctx.chat.id] = [];
  ctx.reply(
    `🤖 *AI Work Assistant*\n\nI'm connected and ready! Ask me anything:\n\n` +
    `• "What should I post for Konjo Games today?"\n` +
    `• "Help me prioritize my tasks"\n` +
    `• "Write a caption for 433 Sport"\n` +
    `• "Summarize my pending work"\n\n` +
    `Just type your question! Type /menu to go back.`,
    { parse_mode: "Markdown" }
  );
});

bot.command("menu", ctx => {
  ctx.reply("Back to main menu 👇", mainMenu());
});

// ─── AI Chat handler ─────────────────────────────────────────────────────────
async function askAI(chatId, userMessage) {
  if (!aiHistory[chatId]) aiHistory[chatId] = [];
  aiHistory[chatId].push({ role: "user", content: userMessage });

  const systemPrompt = `You are a helpful work assistant for a creative professional in Ethiopia managing tasks for 6 companies:
1. 433 Sport Ethiopian (sports media - needs video & graphics)
2. Konjo Games (mobile gaming - graphics only)
3. Masho Creative (creative agency - video & graphics)
4. ECP (video & graphics)
5. Wub Games (gaming - graphics only)
6. Bright Academy (education - graphics only)

Current tasks: ${tasks.map(t => `${t.title} for ${t.company} (${t.type}, ${t.priority} priority, due ${t.time}, ${t.done ? "done" : "pending"})`).join("; ") || "No tasks yet"}

Be concise, practical, and encouraging. Reply in plain text (no markdown).`;

  const response = await axios.post(
    "https://api.anthropic.com/v1/messages",
    {
      model: "claude-sonnet-4-20250514",
      max_tokens: 500,
      system: systemPrompt,
      messages: aiHistory[chatId].slice(-10),
    },
    {
      headers: {
        "x-api-key": ANTHROPIC_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
    }
  );

  const reply = response.data.content[0].text;
  aiHistory[chatId].push({ role: "assistant", content: reply });
  return reply;
}

// ─── Message handler (add task flow + AI) ────────────────────────────────────
bot.on("text", async ctx => {
  userChats.add(ctx.chat.id);
  const chatId = ctx.chat.id;
  const text = ctx.message.text;

  // Add task wizard
  if (addState[chatId]) {
    const state = addState[chatId];

    if (state.step === "title") {
      state.title = text;
      state.step = "company";
      return ctx.reply(
        "Step 2/5 — Which company?\n\n" +
        COMPANIES.map(c => `${c.id}. ${c.name}`).join("\n") +
        "\n\nReply with the number (1–6):"
      );
    }

    if (state.step === "company") {
      const num = parseInt(text);
      const co = COMPANIES.find(c => c.id === num);
      if (!co) return ctx.reply("Please reply with a number 1–6.");
      state.company = co.name;
      state.companyTypes = co.types;
      state.step = "type";
      const typeOptions = co.types.includes("video") ? "1. Graphic\n2. Video\n3. Video + Graphic" : "1. Graphic";
      return ctx.reply(`Step 3/5 — Work type:\n\n${typeOptions}\n\nReply with the number:`);
    }

    if (state.step === "type") {
      const num = parseInt(text);
      const types = state.companyTypes.includes("video")
        ? ["graphic", "video", "both"]
        : ["graphic"];
      const type = types[num - 1];
      if (!type) return ctx.reply("Invalid choice. Reply with the number shown.");
      state.type = type;
      state.step = "priority";
      return ctx.reply("Step 4/5 — Priority?\n\n1. 🔴 High\n2. 🟠 Medium\n3. 🟢 Low\n\nReply with 1, 2, or 3:");
    }

    if (state.step === "priority") {
      const priorities = ["high", "med", "low"];
      const pri = priorities[parseInt(text) - 1];
      if (!pri) return ctx.reply("Reply with 1, 2, or 3.");
      state.priority = pri;
      state.step = "time";
      return ctx.reply("Step 5/5 — Due time?\n\nReply in HH:MM format, e.g. 14:30");
    }

    if (state.step === "time") {
      if (!/^\d{2}:\d{2}$/.test(text)) return ctx.reply("Please use HH:MM format, e.g. 14:30");
      const newTask = {
        id: taskIdCounter++,
        title: state.title,
        company: state.company,
        type: state.type,
        priority: state.priority,
        time: text,
        done: false,
        approved: "pending",
      };
      tasks.push(newTask);
      delete addState[chatId];
      return ctx.reply(
        `✅ Task added!\n\n${formatTask(newTask)}\n\nUse ✅ Mark Done when complete.`,
        mainMenu()
      );
    }
  }

  // AI assistant mode
  if (!text.startsWith("/")) {
    try {
      await ctx.sendChatAction("typing");
      const reply = await askAI(chatId, text);
      ctx.reply(`🤖 ${reply}`);
    } catch (e) {
      ctx.reply("AI is unavailable right now. Check your ANTHROPIC_API_KEY in Railway settings.");
    }
  }
});

// ─── Scheduled notifications ─────────────────────────────────────────────────
// Daily motivation at 8:00 AM (Addis Ababa = UTC+3)
cron.schedule("0 5 * * *", () => {
  userChats.forEach(chatId => {
    bot.telegram.sendMessage(
      chatId,
      `🌅 *Good Morning!*\n\n💡 "${getMotivation()}"\n\n📋 You have ${pendingTasks().length} task(s) pending today. Let's go!`,
      { parse_mode: "Markdown" }
    );
  });
});

// Midday check at 12:00 PM
cron.schedule("0 9 * * *", () => {
  userChats.forEach(chatId => {
    const overdue = overdueTasks();
    if (overdue.length) {
      bot.telegram.sendMessage(
        chatId,
        `⚠️ *Midday Check*\n\n🔴 You have ${overdue.length} overdue task(s):\n` +
        overdue.map(t => `• ${t.title} (${t.company})`).join("\n"),
        { parse_mode: "Markdown" }
      );
    }
  });
});

// End of day at 6:00 PM
cron.schedule("0 15 * * *", () => {
  userChats.forEach(chatId => {
    const total = tasks.length;
    const done = tasks.filter(t => t.done).length;
    bot.telegram.sendMessage(
      chatId,
      `🌆 *End of Day Report*\n\n` +
      `✅ Done: ${done}/${total}\n` +
      `⏳ Remaining: ${total - done}\n\n` +
      `${done === total ? "🎉 All tasks complete! Amazing work today!" : "Keep pushing — tomorrow is a new chance!"}`,
      { parse_mode: "Markdown" }
    );
  });
});

// ─── Launch ──────────────────────────────────────────────────────────────────
bot.launch();
console.log("✅ WorkFlow Tracker Bot is running!");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
