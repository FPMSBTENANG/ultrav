# Komponen pihak ketiga

| Komponen | Kegunaan | Lesen |
|---|---|---|
| [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.4 | Baca, tukar dan tulis video (WebCodecs) | MPL-2.0 |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 | Jalankan model AI dalam browser | MIT |
| [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) v4.6 (hzwer) | Model AI frame interpolation | MIT |
| [vs-rife](https://github.com/HolyWu/vs-rife) (HolyWu) | Seni bina IFNet & pemberat v4.6 yang ditukar ke ONNX | MIT |

Fail model dalam `models/` (dipecahkan kepada `.partN`) dieksport daripada pemberat RIFE v4.6 tanpa sebarang ubahan pada pemberatnya. Input model: `img0`, `img1` [1,3,H,W] (0–1), `timestep` [1]. Output model: `out` [1,3,H,W]. H dan W mesti gandaan 32.
