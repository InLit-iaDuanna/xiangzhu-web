'use client';

/**
 * 老人视角测试对话框：把乡筑的道路/场景照片交给 elder-workbench 的虚拟老人做体验评估。
 * 数据原地取用——项目照片直接传 material_id，由后端读素材盘；也可临时拖入新截图。
 */
import { useEffect, useRef, useState } from 'react';
import { request } from '@/lib/v2/client';

type Photo = { id: string; name: string; src: string };

/** 外部（协作区 AI 动作）触发的自动测试参数；seq 变化即重新触发。 */
export type ElderAutoRun = {
  seq: number;
  persona_ids?: string[];
  photo_index?: number;
  task?: string;
};
type Persona = { id: string; name: string; age: number; tags: string[]; summary: string };
type Item =
  | { status: 'fulfilled'; result: any; model: string; elapsed_ms: number }
  | { status: 'rejected'; persona_id: string; error: string };

const SECS: [string, string][] = [
  ['observed', '我看到的'],
  ['difficulties', '哪里让我困难'],
  ['reasons', '为什么'],
  ['likely_behavior', '我可能会怎么做'],
  ['suggestions', '建议进一步检查'],
  ['uncertainty', '现在无法判断'],
];
const SEV: Record<string, string> = { low: '轻微', medium: '中等', high: '严重' };
const DEFAULT_TASK =
  '你现在需要独自在这个空间中完成日常出行。请从你的身体、感知和认知状态出发，指出当前场景中可能影响你的地方。只描述当前输入能够支持的判断，无法确认的信息必须明确标记。';

async function compress(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const MAX = 1280;
  const sc = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * sc);
  cv.height = Math.round(bmp.height * sc);
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.85);
}

export default function ElderTestDialog({
  open,
  onClose,
  projectId,
  photos,
  autoRun,
  textContext,
  onAutoRunDone,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  photos: Photo[];
  autoRun?: ElderAutoRun | null;
  textContext?: string;
  onAutoRunDone?: (ok: boolean, detail: string) => void;
}) {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [photoIdx, setPhotoIdx] = useState<number>(-1);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [task, setTask] = useState(DEFAULT_TASK);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [comparison, setComparison] = useState<any>(null);

  useEffect(() => {
    if (!open || !projectId) return;
    setError('');
    setItems(null);
    setComparison(null);
    request<{ personas: Persona[] }>(
      `/api/v1/projects/${projectId}/elder-personas`,
    )
      .then((j) => setPersonas(j.personas))
      .catch((e) => setError('老人角色库加载失败：' + (e?.message ?? e)));
  }, [open, projectId]);

  async function pickFile(f: File) {
    if (!/^image\//.test(f.type)) return setError('只支持图片文件');
    try {
      setDataUrl(await compress(f));
      setPhotoIdx(-2); // -2 = 临时截图
    } catch (e: any) {
      setError('图片读取失败：' + (e?.message ?? e));
    }
  }

  /** 执行测试。overrides 供自动模式直接给定选择（绕过尚未落位的 UI state）；返回 null 表示成功，否则为错误文案。 */
  async function run(overrides?: {
    ids?: string[];
    photoIdx?: number;
    task?: string;
  }): Promise<string | null> {
    if (busy) return '正在运行中，请稍候';
    const ids = overrides?.ids ?? [...picked];
    if (ids.length === 0) {
      setError('请勾选至少一位老人');
      return '未选择老人角色';
    }
    const idx = overrides?.photoIdx ?? photoIdx;
    const photo = idx >= 0 ? photos[idx] : null;
    const runTask = overrides?.task ?? task;
    let body: any = { persona_ids: ids, task: runTask };
    if (textContext?.trim()) body.text = textContext.trim();
    const mid =
      photo && idx >= 0
        ? /\/materials\/([^/?]+)/.exec(photo.src)?.[1]
        : null;
    if (mid) body.material_id = mid;
    else if (dataUrl && idx === -2) body.data_url = dataUrl;
    else if (!textContext?.trim()) {
      setError('请选择一张项目照片，或拖入一张截图');
      return '图片库没有可用照片';
    }
    setError('');
    setItems(null);
    setComparison(null);
    setBusy(true);
    const names = ids.map((id) => personas.find((p) => p.id === id)?.name ?? '老人');
    let i = 0;
    const acts = ['正在仔细观察…', '正在琢磨哪里会卡住…', '正在结合自己的经验找问题…'];
    const tick = setInterval(
      () => setHint(names.map((n, k) => n + acts[(i + k) % acts.length]).join('　')),
      2600,
    );
    setHint(names.map((n) => n + acts[0]).join('　'));
    try {
      const out = await request<{ items: Item[]; comparison: any }>(
        `/api/v1/projects/${projectId}/elder-test`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      setItems(out.items);
      setComparison(out.comparison);
      return null;
    } catch (e: any) {
      const message = e?.message ?? String(e);
      setError(message);
      return message;
    } finally {
      clearInterval(tick);
      setBusy(false);
      setHint('');
    }
  }

  // 协作区 AI 动作触发的自动测试：seq 变化即执行一次。personas 需先加载完成。
  const autoRanSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !autoRun || autoRanSeq.current === autoRun.seq) return;
    if (!personas.length) return;
    autoRanSeq.current = autoRun.seq;
    const ids = autoRun.persona_ids?.length
      ? autoRun.persona_ids.filter((id) => personas.some((p) => p.id === id))
      : personas.map((p) => p.id);
    const idx =
      typeof autoRun.photo_index === 'number' &&
      autoRun.photo_index >= 0 &&
      autoRun.photo_index < photos.length
        ? autoRun.photo_index
        : photos.length
          ? 0
          : -1;
    setPicked(new Set(ids));
    if (idx >= 0) {
      setPhotoIdx(idx);
      setDataUrl(null);
    }
    const runTask = autoRun.task?.trim();
    if (runTask) setTask(runTask);
    run({
      ids,
      photoIdx: idx,
      ...(runTask ? { task: runTask } : {}),
    }).then((failure) => onAutoRunDone?.(!failure, failure ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoRun, personas, photos]);

  if (!open) return null;
  const nameOf = (id: string) => {
    const p = personas.find((x) => x.id === id);
    return p ? `${p.name}（${p.age} 岁）` : id;
  };

  return (
    <div className="elder-overlay" onClick={onClose}>
      <style>{`
        .elder-overlay{position:fixed;inset:0;background:rgba(40,30,15,.45);z-index:80;display:flex;align-items:center;justify-content:center;padding:20px}
        .elder-panel{background:#faf6ef;color:#3d3125;width:min(980px,96vw);max-height:92vh;overflow:auto;border-radius:16px;border:1px solid #e8dcc8;padding:22px 26px;box-shadow:0 12px 40px rgba(0,0,0,.25)}
        .elder-h{font-size:18px;font-weight:700;margin-bottom:4px}
        .elder-sub{font-size:12.5px;color:#8a7a63;margin-bottom:14px}
        .elder-sec{font-size:14px;font-weight:600;margin:16px 0 8px;color:#b45309}
        .elder-chips{display:flex;flex-wrap:wrap;gap:8px}
        .elder-chip{border:2px solid #e8dcc8;background:#fff;border-radius:10px;padding:7px 12px;cursor:pointer;font-size:13px;transition:all .15s}
        .elder-chip.on{border-color:#b45309;background:#fdf3e3}
        .elder-chip b{font-size:13.5px}
        .elder-chip span{color:#8a7a63;font-size:11.5px;margin-left:6px}
        .elder-photos{display:flex;gap:10px;flex-wrap:wrap}
        .elder-photo{width:118px;cursor:pointer;border:3px solid transparent;border-radius:10px;overflow:hidden;background:#fff}
        .elder-photo.on{border-color:#b45309}
        .elder-photo img{width:100%;height:74px;object-fit:cover;display:block}
        .elder-photo .n{font-size:11px;color:#3d3125;padding:4px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .elder-task{width:100%;border:1px solid #e8dcc8;border-radius:9px;padding:9px 12px;font-size:13.5px;font-family:inherit;background:#fff;color:#3d3125}
        .elder-drop{border:2px dashed #e8dcc8;border-radius:10px;padding:14px;text-align:center;font-size:12.5px;color:#8a7a63;margin-top:10px;background:#fff}
        .elder-run{margin-top:16px;text-align:center}
        .elder-btn{background:#b45309;color:#fff;border:none;border-radius:11px;padding:12px 42px;font-size:16px;letter-spacing:2px;cursor:pointer}
        .elder-btn:disabled{background:#cbb89b;cursor:not-allowed}
        .elder-hint{margin-top:10px;font-size:12.5px;color:#8a7a63;min-height:18px}
        .elder-err{margin-top:10px;font-size:12.5px;color:#b91c1c;background:#fdeaea;border-radius:8px;padding:8px 12px}
        .elder-card{background:#fffdf8;border:1px solid #e8dcc8;border-left:4px solid #b45309;border-radius:12px;padding:14px 16px;margin-top:12px}
        .elder-rh{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
        .elder-rh .nm{font-weight:700;font-size:15.5px}
        .elder-sev{font-size:11.5px;padding:2px 10px;border-radius:999px}
        .elder-sev.low{background:#e7f4ea;color:#15803d}
        .elder-sev.medium{background:#fdf3e3;color:#b45309}
        .elder-sev.high{background:#fdeaea;color:#b91c1c}
        .elder-t{font-size:12.5px;font-weight:600;color:#b45309;margin-top:8px}
        .elder-card ul{padding-left:20px;font-size:13px;line-height:1.75}
        .elder-cmp .elder-t{color:#6d5a3a}
        .elder-note{font-size:11.5px;color:#8a7a63;margin-top:14px;line-height:1.7}
      `}</style>
      <div className="elder-panel" onClick={(e) => e.stopPropagation()}>
        <div className="elder-h">老人视角测试</div>
        <div className="elder-sub">
          把当前项目的照片交给「老人视角智能体工作台」的虚拟老人体验——同一对象，不同老人看到不同问题。照片从项目素材原地取用，无需导出。
        </div>

        <div className="elder-sec">① 选择老人（可多选并行）</div>
        <div className="elder-chips">
          {personas.map((p) => (
            <div
              key={p.id}
              className={'elder-chip' + (picked.has(p.id) ? ' on' : '')}
              onClick={() =>
                setPicked((s) => {
                  const n = new Set(s);
                  if (n.has(p.id)) n.delete(p.id);
                  else n.add(p.id);
                  return n;
                })
              }
            >
              <b>{p.name}</b>
              <span>{p.age} 岁 · {(p.tags || []).slice(0, 2).join('·')}</span>
            </div>
          ))}
          {personas.length === 0 && <span style={{ fontSize: 12.5, color: '#8a7a63' }}>加载中…</span>}
        </div>

        <div className="elder-sec">② {textContext?.trim() ? '当前路径上下文' : '选择项目照片（或临时拖入截图）'}</div>
        {textContext?.trim() ? (
          <div style={{ whiteSpace: 'pre-wrap', background: '#fff', border: '1px solid #e8dcc8', borderRadius: 9, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.7, color: '#5f503f' }}>
            {textContext}
          </div>
        ) : null}
        <div className="elder-photos">
          {photos.map((ph, i) => (
            <div
              key={ph.id + i}
              className={'elder-photo' + (photoIdx === i ? ' on' : '')}
              onClick={() => {
                setPhotoIdx(i);
                setDataUrl(null);
              }}
            >
              {/* 素材需登录态，同域可直接引用 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph.src} alt={ph.name} />
              <div className="n">{ph.name}</div>
            </div>
          ))}
        </div>
        <div
          className="elder-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) pickFile(f);
          }}
          onClick={() => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = 'image/png,image/jpeg,image/webp';
            inp.onchange = () => inp.files?.[0] && pickFile(inp.files[0]);
            inp.click();
          }}
        >
          {dataUrl && photoIdx === -2
            ? '已载入临时截图 ✓（再点可更换）'
            : '把别的截图拖到这里，或点击选择文件'}
        </div>

        <div className="elder-sec">③ 任务</div>
        <textarea className="elder-task" rows={3} value={task} onChange={(e) => setTask(e.target.value)} />

        <div className="elder-run">
          <button className="elder-btn" disabled={busy} onClick={() => run()}>
            {busy ? '体验中…' : textContext?.trim() ? '让他们评估这条路径' : '让他们体验'}
          </button>
          <div className="elder-hint">{hint}</div>
          {error && <div className="elder-err">{error}</div>}
        </div>

        {items?.map((it, i) => (
          <div className="elder-card" key={i}>
            {it.status === 'rejected' ? (
              <>
                <div className="elder-rh">
                  <span className="nm">{nameOf(it.persona_id)}</span>
                  <span className="elder-sev high">调用失败</span>
                </div>
                <div style={{ fontSize: 13, color: '#8a7a63' }}>{it.error}</div>
              </>
            ) : (
              <>
                <div className="elder-rh">
                  <span className="nm">{nameOf(it.result.persona_id)}</span>
                  <span className={'elder-sev ' + it.result.severity}>
                    困难程度：{SEV[it.result.severity] ?? it.result.severity}
                  </span>
                  <span style={{ fontSize: 11.5, color: '#8a7a63' }}>
                    {Math.round(it.elapsed_ms / 1000)} 秒
                  </span>
                </div>
                {SECS.map(([k, t]) =>
                  it.result[k]?.length ? (
                    <div key={k}>
                      <div className="elder-t">{t}</div>
                      <ul>
                        {it.result[k].map((x: string, j: number) => (
                          <li key={j}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </>
            )}
          </div>
        ))}

        {comparison && (
          <div className="elder-card elder-cmp">
            <div className="elder-rh">
              <span className="nm">综合老人视角</span>
            </div>
            {[
              ['shared_issues', '共性问题'],
              ['persona_specific_issues', '角色特有问题'],
              ['priority_issues', '优先关注'],
              ['need_human_check', '需要人工确认'],
            ].map(([k, t]) =>
              comparison[k]?.length ? (
                <div key={k}>
                  <div className="elder-t">{t}</div>
                  <ul>
                    {comparison[k].map((x: string, j: number) => (
                      <li key={j}>{x}</li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
            {comparison.summary && (
              <div>
                <div className="elder-t">总结</div>
                <div style={{ fontSize: 13, lineHeight: 1.8 }}>{comparison.summary}</div>
              </div>
            )}
          </div>
        )}

        <div className="elder-note">
          输出严格三分：观察事实 / 角色推断 / 需人工确认。结构化虚拟老人视角用于早期发现问题，不替代真实老人测试。
        </div>
      </div>
    </div>
  );
}
