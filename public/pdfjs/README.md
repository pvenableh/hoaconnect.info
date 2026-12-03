# pdf.js decoders

`wasm/` holds the decoders pdf.js loads when a scanned PDF uses JPEG 2000 (`openjpeg.wasm`), JBIG2
(`jbig2.wasm`) or an ICC colour profile (`qcms_bg.wasm`). Without them pdf.js draws such a page blank and says nothing.

Copied unchanged from `pdfjs-dist@6.5.438/wasm` (each decoder's licence file sits beside it). Used by
`core/app/composables/useGoverningPageRender.ts` as `wasmUrl`. The decoders must match the installed `pdfjs-dist`: when
it moves, even by a minor, copy these files from its `wasm/` folder again. (`unpdf`, used on the server, bundles its own
older pdf.js and does not read this folder.)
