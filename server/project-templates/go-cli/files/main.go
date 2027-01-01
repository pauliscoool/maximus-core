// A command-line tool that does date sums.
package main

import (
	"flag"
	"fmt"
	"os"
	"time"
)

func main() {
	// Change these first: each flag has a name, a default and a help line.
	days := flag.Int("days", 100, "how many days from today (negative goes back)")
	from := flag.String("from", "", "start date as YYYY-MM-DD (default today)")
	flag.Parse()

	start := time.Now()
	if *from != "" {
		parsed, err := time.Parse(time.DateOnly, *from)
		if err != nil {
			fmt.Fprintln(os.Stderr, "Write the date like 2030-01-31")
			os.Exit(1)
		}
		start = parsed
	}

	end := start.AddDate(0, 0, *days)
	fmt.Printf("%d days from %s is %s\n", *days, start.Format(time.DateOnly), end.Format("Monday, 2 January 2006"))
	fmt.Println("Try: go run . -days 30 -from 2030-01-01")
}
