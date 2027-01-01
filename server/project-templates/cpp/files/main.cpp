#include <algorithm>
#include <iostream>
#include <numeric>
#include <ranges>
#include <string>
#include <vector>

struct Player {
    std::string name;
    int score;
};

int main() {
    // Change these first.
    std::vector<Player> players{{"Ace", 72}, {"Bolt", 95}, {"Comet", 58}, {"Dash", 88}};

    std::ranges::sort(players, std::ranges::greater{}, &Player::score);

    std::cout << "Leaderboard\n";
    for (int place = 1; const auto& [name, score] : players) {
        std::cout << place++ << ". " << name << "  " << score << '\n';
    }

    const auto passed = std::ranges::count_if(players, [](int s) { return s >= 60; }, &Player::score);
    const auto total = std::accumulate(players.begin(), players.end(), 0,
                                       [](int sum, const Player& p) { return sum + p.score; });
    std::cout << "\nAverage " << total / static_cast<int>(players.size()) << ", " << passed << " scored 60 or more.\n";
}
