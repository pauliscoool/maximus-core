import { Client, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder } from 'discord.js';

try {
  process.loadEnvFile(); // reads .env
} catch {
  // No .env file yet: the check below says what to do.
}

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('No token: copy .env.example to .env and paste your bot token after DISCORD_TOKEN=');
  process.exit(1);
}

// Change these first: describe your commands here, then answer them below.
const commands = [new SlashCommandBuilder().setName('hello').setDescription('Say hello to the bot')];

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set(commands);
  console.log(`Logged in as ${ready.user.tag}. Type /hello in your server.`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'hello') {
    await interaction.reply({ content: `Hello, ${interaction.user}!`, flags: MessageFlags.Ephemeral });
  }
});

client.login(token);
