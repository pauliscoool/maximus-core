data class Book(val title: String, val pages: Int, val read: Int)

fun bar(book: Book): String {
    val filled = book.read * 20 / book.pages
    return "#".repeat(filled) + "-".repeat(20 - filled)
}

fun main() {
    // Change these first: what you are reading.
    val books = listOf(
        Book("The Hobbit", 310, 310),
        Book("Dune", 612, 204),
        Book("Emma", 474, 90),
    )

    for (book in books.sortedByDescending { it.read.toDouble() / it.pages }) {
        println("${book.title.padEnd(12)} [${bar(book)}] ${book.read * 100 / book.pages}%")
    }
    println("\nPages left: ${books.sumOf { it.pages - it.read }}")
}
