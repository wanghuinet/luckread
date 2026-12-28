package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"syscall/js"

	"github.com/slavabobik/fasttext/langid"
)

// The model is fetched by CI from an immutable upstream revision and checked
// against its pinned SHA-256 before this build. It is embedded in the WASM.
//go:embed model/lid.176.ftz
var modelBytes []byte

type result struct {
	Code string  `json:"code"`
	Prob float32 `json:"prob"`
}

func main() {
	detector, err := langid.Load(bytes.NewReader(modelBytes))
	if err != nil {
		js.Global().Set("fastTextInitError", err.Error())
		select {}
	}
	js.Global().Set("fastTextDetect", js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 1 || args[0].Type() != js.TypeString {
			return `{"error":"expected one text argument"}`
		}
		detected, err := detector.Detect(args[0].String())
		if err != nil {
			encoded, _ := json.Marshal(map[string]string{"error": err.Error()})
			return string(encoded)
		}
		encoded, _ := json.Marshal(result{Code: detected.Code, Prob: detected.Prob})
		return string(encoded)
	}))
	select {}
}
