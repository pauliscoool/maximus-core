require "sinatra"
require "json"

set :port, ENV.fetch("PORT", 3000).to_i
set :bind, "127.0.0.1"

# Change these first: your own quotes.
QUOTES = [
  { text: "Simplicity is prerequisite for reliability.", by: "Edsger Dijkstra" },
  { text: "Make it work, make it right, make it fast.", by: "Kent Beck" },
  { text: "Programs must be written for people to read.", by: "Harold Abelson" },
].freeze

get "/" do
  send_file File.join(settings.public_folder, "index.html")
end

get "/api/quote" do
  content_type :json
  QUOTES.sample.to_json
end

puts "Listening on http://localhost:#{settings.port}"
$stdout.flush
