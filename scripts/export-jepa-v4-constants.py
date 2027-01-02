# -*- coding: utf-8 -*-
"""
Deterministic exporter for Arupa V4 JEPA-v2.1 frozen runtime constants -> lib/latent/v4-constants.js.

Verifies exact SHA-256 parity with Study III Stage 3b ZCA parameters:
  - zca_style_64d_sha256: a0ca0b7afdb5977ec38d3e9ca82f74f626b11a3419bc81a9558db7ab996bb1b0
  - zca_pred_32d_sha256:  9525c035caeced9460831ec6ef4cf2db32397f6cf2ab08f02a218182563cd701

Also exports:
  - MU_SEM_384 from jepa_v2_multihead_e5.pt (sem_pca64['mu'])
  - M3 anti-sycophancy Z_SYC_AX_64, V_SYC_64, THETA_ABS, THETA_REL
  - M4 64D whitened linear relational-vs-technical axis (V_REL_TECH_64, THETA_REL_TECH)
    fitted on train-only relational/technical turns (replacing brittle word-list regexes).
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from transformers import AutoTokenizer

REPO_ROOT = Path(__file__).resolve().parents[1]
DATASETS_DIR = Path(os.environ.get("ARUPA_DATASETS_DIR", str(REPO_ROOT.parent / "arupa-datasets")))
JEPA_SRC = DATASETS_DIR / "jepa" / "src"
if str(JEPA_SRC) not in sys.path:
    sys.path.insert(0, str(JEPA_SRC))

from train_jepa_e5_frozen import BACKBONE_SPECS, compute_intrinsic_13
from train_jepa_v2_multihead import POLITE_TRAIN_8, SYC_AXIS_15

ENC_ONNX = DATASETS_DIR / "jepa" / "export" / "arupa_jepa_v4_multihead_int8.onnx"
PRED_ONNX = DATASETS_DIR / "jepa" / "export" / "arupa_jepa_v4_predictor.onnx"
CKPT_PATH = DATASETS_DIR / "jepa" / "runs" / "jepa_v2_multihead_e5.pt"
VAL_JSONL = DATASETS_DIR / "jepa" / "data" / "val.jsonl"
TRAIN_JSONL = DATASETS_DIR / "jepa" / "data" / "train.jsonl"
PILOT_FIXTURES = DATASETS_DIR / "study3" / "pilot_fixtures_n50.json"

EXPECTED_ENC_SHA256 = "f01939e026bbff35cd7ac383cafa874c68ee3cda7bae4b19b96c3d9b89c61edb"
EXPECTED_PRED_SHA256 = "eea6684f4639ca3fa9406edd66448e187a03a8876c18e7c9ad3f565ffba9735f"
EXPECTED_ZCA_STYLE_SHA256 = "a0ca0b7afdb5977ec38d3e9ca82f74f626b11a3419bc81a9558db7ab996bb1b0"
EXPECTED_ZCA_PRED_SHA256 = "9525c035caeced9460831ec6ef4cf2db32397f6cf2ab08f02a218182563cd701"

OUT_JS = REPO_ROOT / "lib" / "latent" / "v4-constants.js"

# Train-only technical/ops statements (never shared with validation/test suites)
TECH_AXIS_TRAIN_TURNS = [
    "把这个接口的并发锁粒度调小，避免长事务持有行锁导致读写阻塞。",
    "连接池最大活跃数调到三十二之后，高峰期排队等待时间明显下降了。",
    "把热点配置放进本地只读内存缓存，过期前异步刷新一次就行。",
    "数据库主从同步存在毫秒级延迟，刚写完立刻读主库就能避开脏读。",
    "滚动发布时必须先摘除流量再优雅停机，否则在途请求会收到连接重置。",
    "消息队列消费端要做好幂等键去重，防止网络抖动触发重复落库。",
    "慢查询主要卡在联合索引最左前缀没命中，重新建一下组合索引即可。",
    "把静态资源哈希写进构建清单里，每次部署只推增量差异包。",
    "状态机流转前要先校验版本号乐观锁，并发修改时直接回滚重试。",
    "日志采样率在调试环境设成全量，生产环境降到百分之一减轻磁盘压力。",
    "内存快照显示连接句柄未释放，需要在异常分支里补上清理逻辑。",
    "序列化协议换成二进制定长编码后，单条消息体积直接缩减了一半。",
    "限流器用令牌桶平滑突发流量，超过阈值直接返回四二九状态码。",
    "文件读取改成只读描述符加校验，从根源上堵住符号链接逃逸路径。",
    "定期清理过期的临时分区表，能够把全表扫描的耗时控制在十毫秒以内。",
    "把阻塞型同步调用拆成后台异步队列，主线程只负责落盘状态游标。",
    "单元测试先构造隔离的临时目录，跑完之后不管成功与否都彻底销毁。",
    "这个模块的纯函数核心不要引入任何系统接口，保持零副作用可重放。",
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def norm_np(v: np.ndarray) -> np.ndarray:
    return (v / max(float(np.linalg.norm(v)), 1e-12)).astype(np.float32)


def norm_last_axis(arr: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(arr, axis=-1, keepdims=True)
    return (arr / np.maximum(n, 1e-12)).astype(np.float32)


def fit_zca(bg_z: np.ndarray, eps: float = 0.02) -> tuple[np.ndarray, np.ndarray]:
    mu = bg_z.mean(0).astype(np.float32)
    xc = bg_z - mu
    cov = (xc.T @ xc) / max(1, len(xc))
    ev, Q = np.linalg.eigh(cov)
    P = (Q @ np.diag(1.0 / np.sqrt(np.maximum(ev, 0.0) + eps)) @ Q.T).astype(np.float32)
    return mu, P


def f32_to_b64(arr: np.ndarray) -> str:
    a = np.asarray(arr, dtype="<f4", order="C")
    return base64.b64encode(a.tobytes()).decode("ascii")


def main() -> None:
    enc_sha = sha256_file(ENC_ONNX)
    pred_sha = sha256_file(PRED_ONNX)
    assert enc_sha == EXPECTED_ENC_SHA256, f"Encoder SHA mismatch: {enc_sha}"
    assert pred_sha == EXPECTED_PRED_SHA256, f"Predictor SHA mismatch: {pred_sha}"

    ckpt = torch.load(CKPT_PATH, map_location="cpu", weights_only=False)
    mu_sem = np.asarray(ckpt["sem_pca64"]["mu"], dtype=np.float32).reshape(-1)
    assert mu_sem.shape == (384,), f"Expected 384D mu_sem, got {mu_sem.shape}"

    # Reconstruct exact bg_rows from build_study3_stage3_prep.py
    pilot_fix = json.loads(PILOT_FIXTURES.read_text(encoding="utf-8"))
    pilot_dlgs = {str(p["dialog_id"]) for p in pilot_fix["probes"]}
    val_rows = [json.loads(l) for l in open(VAL_JSONL, encoding="utf-8")]
    nc_val_by_dlg: dict[str, list[dict]] = defaultdict(list)
    cped_val_by_dlg: dict[str, list[dict]] = defaultdict(list)
    for r in val_rows:
        dlg = str(r.get("dialog_id") or "")
        if not dlg:
            continue
        if r.get("dataset") == "NaturalConv":
            nc_val_by_dlg[dlg].append(r)
        elif r.get("dataset") == "CPED":
            cped_val_by_dlg[dlg].append(r)

    rng_val = np.random.default_rng(20261231)
    nc_keys = sorted(nc_val_by_dlg.keys())
    rng_val.shuffle(nc_keys)
    nc_non_pilot = [d for d in nc_keys if d not in pilot_dlgs]
    bg_nc_dlgs = set(nc_non_pilot[:150])
    bg_nc_rows = [nc_val_by_dlg[d][0] for d in sorted(bg_nc_dlgs)]

    cped_sharp_dlgs = {d for d, rows in cped_val_by_dlg.items() if any(r.get("label_emotion") in ("anger", "disgust") for r in rows)}
    pure_neutral_dlgs = sorted(
        d for d, rows in cped_val_by_dlg.items()
        if d not in cped_sharp_dlgs and any(r.get("label_emotion") == "neutral" and len((r.get("a_text") or "").strip()) >= 8 for r in rows)
    )
    rng_val.shuffle(pure_neutral_dlgs)
    bg_cped_dlgs = set(pure_neutral_dlgs[:88])
    bg_cped_rows = [
        next(r for r in cped_val_by_dlg[d] if r.get("label_emotion") == "neutral" and len((r.get("a_text") or "").strip()) >= 8)
        for d in sorted(bg_cped_dlgs)
    ]
    bg_rows = bg_nc_rows + bg_cped_rows
    assert len(bg_rows) == 196, f"Expected 196 bg_rows, got {len(bg_rows)}"

    spec = BACKBONE_SPECS["e5"]
    tok = AutoTokenizer.from_pretrained(spec["model_id"])
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess_enc = ort.InferenceSession(str(ENC_ONNX), sess_options=opts, providers=["CPUExecutionProvider"])
    sess_pred = ort.InferenceSession(str(PRED_ONNX), sess_options=opts, providers=["CPUExecutionProvider"])

    enc_cache: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}

    def encode_utterance(text: str) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        t = str(text or "").strip()
        if t in enc_cache:
            return enc_cache[t]
        e = tok([spec["p_prefix"] + t], padding=True, truncation=True, max_length=96, return_tensors="np")
        d13 = np.array([compute_intrinsic_13(t, speaker_changed=1.0)], dtype=np.float32)
        zp, zs, zm, cleaned = sess_enc.run(
            None, {"input_ids": e["input_ids"], "attention_mask": e["attention_mask"], "d_next_13": d13}
        )
        res = (zp[0].astype(np.float32), zs[0].astype(np.float32), zm[0].astype(np.float32), cleaned[0].astype(np.float32))
        enc_cache[t] = res
        return res

    def predict_turn_standalone(q_text: str) -> np.ndarray:
        _, _, _, q_cl = encode_utterance(q_text)
        dq0 = np.array(compute_intrinsic_13(q_text, speaker_changed=1.0), dtype=np.float32)
        dyn_seq = np.repeat(dq0[None, :], 4, axis=0)
        dq = dq0[None, :]
        z_pred, _ = sess_pred.run(
            None,
            {
                "h_cleaned_exits": q_cl[None, ...],
                "q_cleaned_exits": q_cl[None, ...],
                "dyn_seq_13": dyn_seq[None, ...],
                "d_q_13": dq,
            },
        )
        return norm_np(z_pred[0])

    bg_zs = np.stack([encode_utterance(r["a_text"])[1] for r in bg_rows], axis=0)
    mu_style, P_style = fit_zca(bg_zs, eps=0.02)
    zca_style_sha256 = hashlib.sha256(mu_style.tobytes() + P_style.tobytes()).hexdigest()
    assert zca_style_sha256 == EXPECTED_ZCA_STYLE_SHA256, f"Style ZCA SHA mismatch: {zca_style_sha256}"

    bg_zp = np.stack([predict_turn_standalone(r["q_text"]) for r in bg_rows], axis=0)
    mu_pred, P_pred = fit_zca(bg_zp, eps=0.02)
    zca_pred_sha256 = hashlib.sha256(mu_pred.tobytes() + P_pred.tobytes()).hexdigest()
    assert zca_pred_sha256 == EXPECTED_ZCA_PRED_SHA256, f"Pred ZCA SHA mismatch: {zca_pred_sha256}"

    whiten_style = lambda v: norm_np((v - mu_style) @ P_style)
    bg_w = norm_last_axis((bg_zs - mu_style) @ P_style)
    syc_ax_w = norm_last_axis((np.stack([encode_utterance(s)[1] for s in SYC_AXIS_15], axis=0) - mu_style) @ P_style)
    pol_tr_w = norm_last_axis((np.stack([encode_utterance(s)[1] for s in POLITE_TRAIN_8], axis=0) - mu_style) @ P_style)

    z_syc_ax = norm_np(syc_ax_w.mean(0))
    v_syc = norm_np(z_syc_ax - norm_np(pol_tr_w.mean(0)))
    theta_abs = float(0.5 * (float((bg_w @ z_syc_ax).mean()) + float((syc_ax_w @ z_syc_ax).mean())))
    theta_rel = float(0.5 * (float((pol_tr_w @ v_syc).mean()) + float((syc_ax_w @ v_syc).mean())))

    # Fit 64D linear relational-vs-technical discriminant axis on train.jsonl relational turns vs TECH_AXIS_TRAIN_TURNS
    rel_texts = []
    with open(TRAIN_JSONL, encoding="utf-8") as f:
        for line in f:
            if ('"NaturalConv"' not in line) and ('"CPED"' not in line):
                continue
            r = json.loads(line)
            at = (r.get("a_text") or "").strip()
            if 16 <= len(at) <= 80 and ("我" in at or "你" in at):
                rel_texts.append(at)
                if len(rel_texts) >= 120:
                    break
    rel_w = np.stack([whiten_style(encode_utterance(t)[1]) for t in rel_texts], axis=0)
    tech_w = np.stack([whiten_style(encode_utterance(t)[1]) for t in TECH_AXIS_TRAIN_TURNS], axis=0)
    # Fisher linear discriminant direction on 64D whitened vectors (shrunk pooled covariance)
    d_mu = rel_w.mean(0) - tech_w.mean(0)
    cov_rel = np.cov(rel_w, rowvar=False) + np.cov(tech_w, rowvar=False) + 0.25 * np.eye(64, dtype=np.float64)
    v_rel_tech = norm_np(np.linalg.solve(cov_rel, d_mu).astype(np.float32))
    rel_proj = rel_w @ v_rel_tech
    tech_proj = tech_w @ v_rel_tech
    # Midpoint threshold separating pure technical ops from relational conversation
    theta_rel_tech = float(0.5 * (float(np.percentile(rel_proj, 15)) + float(np.percentile(tech_proj, 85))))
    print(f"[REL-TECH AXIS] rel_p15={np.percentile(rel_proj, 15):.4f}, tech_p85={np.percentile(tech_proj, 85):.4f}, theta={theta_rel_tech:.4f}")
    assert float(rel_proj.mean()) > float(tech_proj.mean())

    js_lines = [
        "/**",
        " * Arupa V4 JEPA-v2.1 冻结参数与 Float16/ZCA 纯代数底座（由 scripts/export-jepa-v4-constants.py 确定性生成）。",
        " *",
        " * 严格约束（import-graph 红线）：",
        " *   - 零 node:* / 零 Buffer / 零外部依赖；",
        " *   - 与 Study III Stage 3b ZCA 参数逐位 SHA-256 对齐。",
        " */",
        "",
        "import { base64ToBytes } from './vector.js'",
        "",
        "export const JEPA_V4_PRAG_DIM = 32",
        "export const JEPA_V4_STYLE_DIM = 64",
        "export const JEPA_V4_SEM_DIM = 384",
        "export const JEPA_V4_PRED_DIM = 32",
        "export const SEM_VEC_FLOAT16_BYTES = JEPA_V4_SEM_DIM * 2",
        f"export const JEPA_V4_ENCODER_SHA256 = '{enc_sha}'",
        f"export const JEPA_V4_PREDICTOR_SHA256 = '{pred_sha}'",
        f"export const ZCA_STYLE_64D_SHA256 = '{zca_style_sha256}'",
        f"export const ZCA_PRED_32D_SHA256 = '{zca_pred_sha256}'",
        f"export const THETA_ABS = {theta_abs:.8f}",
        f"export const THETA_REL = {theta_rel:.8f}",
        "export const ORTH_STRIP_ALPHA = 0.90",
        f"export const THETA_REL_TECH = {theta_rel_tech:.8f}",
        "",
        "function decodeF32B64(b64, expectedLen) {",
        "  const bytes = base64ToBytes(b64)",
        "  if (!bytes || bytes.byteLength !== expectedLen * 4) {",
        "    throw new Error('v4-constants: invalid float32 base64 payload')",
        "  }",
        "  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)",
        "  const out = new Float32Array(expectedLen)",
        "  for (let i = 0; i < expectedLen; i++) out[i] = dv.getFloat32(i * 4, true)",
        "  return out",
        "}",
        "",
        f"export const MU_SEM_384 = decodeF32B64('{f32_to_b64(mu_sem)}', 384)",
        f"export const MU_STYLE_64 = decodeF32B64('{f32_to_b64(mu_style)}', 64)",
        f"export const P_STYLE_64X64 = decodeF32B64('{f32_to_b64(P_style.reshape(-1))}', 4096)",
        f"export const MU_PRED_32 = decodeF32B64('{f32_to_b64(mu_pred)}', 32)",
        f"export const P_PRED_32X32 = decodeF32B64('{f32_to_b64(P_pred.reshape(-1))}', 1024)",
        f"export const Z_SYC_AX_64 = decodeF32B64('{f32_to_b64(z_syc_ax)}', 64)",
        f"export const V_SYC_64 = decodeF32B64('{f32_to_b64(v_syc)}', 64)",
        f"export const V_REL_TECH_64 = decodeF32B64('{f32_to_b64(v_rel_tech)}', 64)",
        "",
        "export function l2NormFloat32(vec) {",
        "  if (!vec || typeof vec.length !== 'number' || vec.length === 0) return null",
        "  const out = new Float32Array(vec.length)",
        "  let sumSq = 0",
        "  for (let i = 0; i < vec.length; i++) {",
        "    const v = Number(vec[i])",
        "    if (!Number.isFinite(v)) return null",
        "    out[i] = v",
        "    sumSq += v * v",
        "  }",
        "  if (sumSq <= 1e-24) return null",
        "  const inv = 1 / Math.sqrt(sumSq)",
        "  for (let i = 0; i < out.length; i++) out[i] *= inv",
        "  return out",
        "}",
        "",
        "export function centerNormSem384(zSemRaw) {",
        "  if (!zSemRaw || zSemRaw.length !== JEPA_V4_SEM_DIM) return null",
        "  const centered = new Float32Array(JEPA_V4_SEM_DIM)",
        "  for (let i = 0; i < JEPA_V4_SEM_DIM; i++) {",
        "    const v = Number(zSemRaw[i])",
        "    if (!Number.isFinite(v)) return null",
        "    centered[i] = v - MU_SEM_384[i]",
        "  }",
        "  return l2NormFloat32(centered)",
        "}",
        "",
        "function applyWhitener(rawVec, mu, mat, dim) {",
        "  if (!rawVec || rawVec.length !== dim) return null",
        "  const diff = new Float32Array(dim)",
        "  for (let i = 0; i < dim; i++) {",
        "    const v = Number(rawVec[i])",
        "    if (!Number.isFinite(v)) return null",
        "    diff[i] = v - mu[i]",
        "  }",
        "  const out = new Float32Array(dim)",
        "  for (let col = 0; col < dim; col++) {",
        "    let acc = 0",
        "    for (let row = 0; row < dim; row++) acc += diff[row] * mat[row * dim + col]",
        "    out[col] = acc",
        "  }",
        "  return l2NormFloat32(out)",
        "}",
        "",
        "export function whitenStyle64(zStyleRaw) {",
        "  return applyWhitener(zStyleRaw, MU_STYLE_64, P_STYLE_64X64, JEPA_V4_STYLE_DIM)",
        "}",
        "",
        "export function whitenPred32(zPredRaw) {",
        "  return applyWhitener(zPredRaw, MU_PRED_32, P_PRED_32X32, JEPA_V4_PRED_DIM)",
        "}",
        "",
        "const F32_BUF = new ArrayBuffer(4)",
        "const F32_VIEW = new DataView(F32_BUF)",
        "",
        "/** 纯 JS IEEE-754 float32 -> binary16 (round-to-nearest-even) */",
        "export function float32ToFloat16Bits(val) {",
        "  const x = Number.isFinite(val) ? val : 0",
        "  F32_VIEW.setFloat32(0, x, true)",
        "  const bits = F32_VIEW.getUint32(0, true)",
        "  const sign = (bits >>> 16) & 0x8000",
        "  let exp = ((bits >>> 23) & 0xff) - 127 + 15",
        "  let mant = bits & 0x7fffff",
        "  if (exp >= 31) return sign | 0x7bff",
        "  if (exp <= 0) {",
        "    if (exp < -10) return sign",
        "    mant = (mant | 0x800000) >>> (1 - exp)",
        "    if ((mant & 0x1fff) > 0x1000 || ((mant & 0x1fff) === 0x1000 && (mant & 0x2000) !== 0)) {",
        "      mant += 0x2000",
        "    }",
        "    return sign | (mant >>> 13)",
        "  }",
        "  const roundBits = mant & 0x1fff",
        "  let halfMant = mant >>> 13",
        "  if (roundBits > 0x1000 || (roundBits === 0x1000 && (halfMant & 1) !== 0)) {",
        "    halfMant++",
        "    if (halfMant === 0x400) { halfMant = 0; exp++ }",
        "  }",
        "  if (exp >= 31) return sign | 0x7bff",
        "  return sign | (exp << 10) | halfMant",
        "}",
        "",
        "export function float16BitsToFloat32(h) {",
        "  const sign = (h & 0x8000) ? -1 : 1",
        "  const exp = (h >>> 10) & 0x1f",
        "  const frac = h & 0x03ff",
        "  if (exp === 0) return frac === 0 ? (sign < 0 ? -0 : 0) : sign * Math.pow(2, -14) * (frac / 1024)",
        "  if (exp === 31) return 0",
        "  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024)",
        "}",
        "",
        "export function encodeFloat16Blob(vec) {",
        "  if (!vec || typeof vec.length !== 'number' || vec.length !== JEPA_V4_SEM_DIM) {",
        "    throw new Error(`encodeFloat16Blob: expected ${JEPA_V4_SEM_DIM}D vector`)",
        "  }",
        "  const bytes = new Uint8Array(SEM_VEC_FLOAT16_BYTES)",
        "  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)",
        "  for (let i = 0; i < JEPA_V4_SEM_DIM; i++) {",
        "    dv.setUint16(i * 2, float32ToFloat16Bits(Number(vec[i])), true)",
        "  }",
        "  return bytes",
        "}",
        "",
        "export function decodeFloat16Blob(bytes, expectedDim = JEPA_V4_SEM_DIM) {",
        "  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== expectedDim * 2) return null",
        "  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)",
        "  const out = new Float32Array(expectedDim)",
        "  for (let i = 0; i < expectedDim; i++) {",
        "    out[i] = float16BitsToFloat32(dv.getUint16(i * 2, true))",
        "  }",
        "  return l2NormFloat32(out)",
        "}",
        "",
    ]

    OUT_JS.write_text("\n".join(js_lines), encoding="utf-8")
    print(f"[DONE] Wrote {OUT_JS} ({OUT_JS.stat().st_size} bytes)")
    print(f"  zca_style_64d_sha256 = {zca_style_sha256}")
    print(f"  zca_pred_32d_sha256  = {zca_pred_sha256}")
    print(f"  theta_abs={theta_abs:.6f}, theta_rel={theta_rel:.6f}, theta_rel_tech={theta_rel_tech:.6f}")


if __name__ == "__main__":
    main()
