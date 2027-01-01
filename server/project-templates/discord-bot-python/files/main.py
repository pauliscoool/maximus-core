import os
import sys

import discord
from discord import app_commands
from dotenv import load_dotenv

load_dotenv()
token = os.environ.get("DISCORD_TOKEN")
if not token:
    sys.exit("No token: copy .env.example to .env and paste your bot token after DISCORD_TOKEN=")


class Bot(discord.Client):
    def __init__(self):
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self):
        await self.tree.sync()  # Tells Discord which slash commands exist.

    async def on_ready(self):
        print(f"Logged in as {self.user}. Type /hello in your server.")


bot = Bot()


# Change this first: add more commands the same way.
@bot.tree.command(description="Say hello to the bot")
async def hello(interaction: discord.Interaction):
    await interaction.response.send_message(f"Hello, {interaction.user.mention}!", ephemeral=True)


bot.run(token)
