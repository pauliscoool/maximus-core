import java.util.Comparator;
import java.util.List;

public class Main {
    // A record is a small class that only holds data.
    record Planet(String name, double gravity) {}

    public static void main(String[] args) {
        // Change these first.
        double weight = 70;
        var planets = List.of(
                new Planet("Mercury", 0.38),
                new Planet("Venus", 0.91),
                new Planet("Mars", 0.38),
                new Planet("Jupiter", 2.53),
                new Planet("Neptune", 1.14));

        System.out.printf("Something weighing %.0f kg on Earth would weigh:%n", weight);
        planets.stream()
                .sorted(Comparator.comparingDouble(Planet::gravity))
                .forEach(p -> System.out.printf("  %-8s %6.1f kg%n", p.name(), weight * p.gravity()));
    }
}
