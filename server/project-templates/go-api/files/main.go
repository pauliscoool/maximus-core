// A web server using only the Go standard library.
package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"
)

//go:embed index.html
var page []byte // index.html is built into the program.

type City struct {
	Name string `json:"name"`
	Zone string `json:"zone"`
	Time string `json:"time"`
}

// Change these first: pick the cities you care about.
var cities = []City{
	{Name: "London", Zone: "Europe/London"},
	{Name: "New York", Zone: "America/New_York"},
	{Name: "Tokyo", Zone: "Asia/Tokyo"},
}

func listCities(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	out := make([]City, 0, len(cities))
	for _, city := range cities {
		zone, err := time.LoadLocation(city.Zone)
		if err != nil {
			http.Error(w, "unknown time zone: "+city.Zone, http.StatusInternalServerError)
			return
		}
		city.Time = now.In(zone).Format("15:04")
		out = append(out, city)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(page)
	})
	mux.HandleFunc("GET /api/cities", listCities)

	fmt.Printf("Listening on http://localhost:%s\n", port)
	log.Fatal(http.ListenAndServe("127.0.0.1:"+port, mux)) // this computer only
}
