package main

import (
	"fmt"
	"time"
)

func add(a, b int) int {
	sum := a + b
	return sum
}

func main() {
	for i := 0; i < 3; i++ {
		value := add(i, 10)
		fmt.Printf("tick=%d value=%d\n", i, value)
		time.Sleep(250 * time.Millisecond)
	}
}
