package main

import (
	"fmt"
	"log"
	"net/http"
	"os"
)

func compute(n int) int {
	result := n*2 + 1
	return result
}

func handleCompute(w http.ResponseWriter, r *http.Request) {
	value := compute(20)
	fmt.Fprintf(w, "value=%d\n", value)
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "18080"
	}
	abc := 123
	_ = abc
	mux := http.NewServeMux()
	mux.HandleFunc("/compute", handleCompute)

	addr := ":" + port
	log.Printf("listening on %s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}
