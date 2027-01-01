# Change this first: any text you like.
text = <<~TEXT
  A small program is a good place to start. Start small, run it often,
  and change one thing at a time. Small steps add up.
TEXT

words = text.downcase.scan(/[a-z']+/)

puts "#{words.size} words, #{words.uniq.size} different ones"
puts
puts "Most used:"

words.tally.sort_by { |word, count| [-count, word] }.first(5).each do |word, count|
  puts "  #{word.ljust(8)} #{'*' * count}"
end
