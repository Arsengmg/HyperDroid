import React, { useEffect, useRef, useState } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import { selectActiveProject, useStudioStore } from '../store/useStudioStore';
import { parseVariablesSchema } from '../engine/aiCodeNormalizer';

type EditorTab = 'html' | 'css' | 'js' | 'vars-json' | 'vars-ui';

interface CodeEditorPaneProps {
  onOpenLint?: () => void;
  lintErrors?: number;
  onApplyAndPreview?: () => void;
}

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  onOpenLint,
  lintErrors = 0,
  onApplyAndPreview
}) => {
  const project = useStudioStore(selectActiveProject);
  const updateActiveProject = useStudioStore((s) => s.updateActiveProject);
  const setCodeMode = useStudioStore((s) => s.setCodeMode);
  const reloadPreview = useStudioStore((s) => s.reloadPreview);

  const [tab, setTab] = useState<EditorTab>('html');
  const cmHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const isApplyingExternalRef = useRef(false);

  const effectiveTab: EditorTab =
    project.codeMode === 'single-html' && (tab === 'css' || tab === 'js') ? 'html' : tab;

  const currentStoreDoc =
    effectiveTab === 'vars-json'
      ? project.variablesJson
      : project.codeMode === 'single-html'
        ? project.singleHtml
        : effectiveTab === 'html'
          ? project.indexHtml
          : effectiveTab === 'css'
            ? project.styleCss
            : project.scriptJs;

  useEffect(() => {
    if (effectiveTab === 'vars-ui') {
      viewRef.current?.destroy();
      viewRef.current = null;
      return;
    }
    const host = cmHostRef.current;
    if (!host) return;

    viewRef.current?.destroy();

    const activeProj = selectActiveProject(useStudioStore.getState());
    const initialDoc = (() => {
      if (effectiveTab === 'vars-json') return activeProj.variablesJson;
      if (activeProj.codeMode === 'single-html') return activeProj.singleHtml;
      if (effectiveTab === 'html') return activeProj.indexHtml;
      if (effectiveTab === 'css') return activeProj.styleCss;
      return activeProj.scriptJs;
    })();

    const langExt =
      effectiveTab === 'html'
        ? html()
        : effectiveTab === 'css'
          ? css()
          : effectiveTab === 'js'
            ? javascript()
            : json();

    const startState = EditorState.create({
      doc: initialDoc,
      extensions: [
        basicSetup,
        oneDark,
        langExt,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || isApplyingExternalRef.current) return;
          const nextText = update.state.doc.toString();
          const state = useStudioStore.getState();
          const active = selectActiveProject(state);
          if (effectiveTab === 'vars-json') {
            state.updateActiveProject({ variablesJson: nextText });
          } else if (active.codeMode === 'single-html') {
            state.updateActiveProject({ singleHtml: nextText });
          } else if (effectiveTab === 'html') {
            state.updateActiveProject({ indexHtml: nextText });
          } else if (effectiveTab === 'css') {
            state.updateActiveProject({ styleCss: nextText });
          } else {
            state.updateActiveProject({ scriptJs: nextText });
          }
        })
      ]
    });

    viewRef.current = new EditorView({
      state: startState,
      parent: host
    });

    return () => {
      viewRef.current?.destroy();
      viewRef.current = null;
    };
  }, [project.id, project.codeMode, effectiveTab]);

  // Keep CodeMirror synchronized with Undo/Redo, AI Studio revisions, and Linter Auto-Fix
  useEffect(() => {
    const view = viewRef.current;
    if (!view || effectiveTab === 'vars-ui') return;
    const editorDoc = view.state.doc.toString();
    if (editorDoc !== currentStoreDoc) {
      isApplyingExternalRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: editorDoc.length, insert: currentStoreDoc }
        });
      } finally {
        isApplyingExternalRef.current = false;
      }
    }
  }, [currentStoreDoc, effectiveTab]);

  const variables = parseVariablesSchema(project.variablesJson);

  function updateVariableValue(key: string, nextVal: string | number) {
    try {
      const obj = JSON.parse(project.variablesJson || '{}');
      obj[key] = nextVal;
      updateActiveProject({ variablesJson: JSON.stringify(obj, null, 2) });
      reloadPreview();
    } catch (err) {
      console.warn('[HyperDroid CodeEditor] JSON variabel belum valid:', err);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Single Clean Toolbar */}
      <div className="panel-bar" style={{ padding: '6px 10px' }}>
        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            type="button"
            className={`btn ${project.codeMode === 'single-html' ? 'btn-active' : ''}`}
            style={{ minHeight: '36px', padding: '0 8px', fontSize: '11px' }}
            onClick={() => setCodeMode('single-html')}
          >
            1 File
          </button>
          <button
            type="button"
            className={`btn ${project.codeMode === 'split-tabs' ? 'btn-active' : ''}`}
            style={{ minHeight: '36px', padding: '0 8px', fontSize: '11px' }}
            onClick={() => setCodeMode('split-tabs')}
          >
            3 File
          </button>
        </div>

        <div style={{ display: 'flex', gap: '4px' }}>
          {onOpenLint && (
            <button
              type="button"
              className={`btn ${lintErrors > 0 ? 'btn-danger' : ''}`}
              style={{ minHeight: '36px', padding: '0 9px', fontSize: '11px' }}
              onClick={onOpenLint}
            >
              Cek Kode: {lintErrors > 0 ? `${lintErrors}E` : 'Aman'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: '36px', padding: '0 10px', fontSize: '11px' }}
            onClick={() => {
              reloadPreview();
              onApplyAndPreview?.();
            }}
          >
            Terapkan
          </button>
        </div>
      </div>

      <div className="tab-strip no-scrollbar" role="tablist" aria-label="Berkas Kode">
        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === 'html'}
          className="tab-btn"
          onClick={() => setTab('html')}
        >
          index.html
        </button>
        {project.codeMode === 'split-tabs' && (
          <>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'css'}
              className="tab-btn"
              onClick={() => setTab('css')}
            >
              style.css
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'js'}
              className="tab-btn"
              onClick={() => setTab('js')}
            >
              script.js
            </button>
          </>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === 'vars-json'}
          className="tab-btn"
          onClick={() => setTab('vars-json')}
        >
          variables.json
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={effectiveTab === 'vars-ui'}
          className="tab-btn"
          onClick={() => setTab('vars-ui')}
        >
          Variabel ({variables.length})
        </button>
      </div>

      {effectiveTab === 'vars-ui' ? (
        <div className="screen-scroll thin-scroll">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {variables.length === 0 ? (
              <div className="card">
                <strong style={{ fontSize: '12px' }}>Belum ada variabel</strong>
                <p style={{ margin: 0, color: 'var(--on-surface-variant)', fontSize: '12px' }}>
                  Tambahkan pasangan key/nilai di tab <code>variables.json</code> untuk mengatur teks atau warna tanpa mengedit kode HTML.
                </p>
              </div>
            ) : (
              variables.map((item) => (
                <div key={item.key} className="card">
                  <label htmlFor={`var-${item.key}`} className="field-label">
                    {item.label} ({item.key})
                  </label>
                  {item.type === 'color' ? (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        id={`var-${item.key}`}
                        type="color"
                        value={String(item.value)}
                        onChange={(e) => updateVariableValue(item.key, e.target.value)}
                        style={{ width: '56px', height: '44px', padding: '2px', border: '1px solid var(--border-strong)', borderRadius: '6px', background: 'transparent' }}
                      />
                      <input
                        type="text"
                        className="input tabular"
                        aria-label={`${item.key} hex`}
                        value={String(item.value)}
                        onChange={(e) => updateVariableValue(item.key, e.target.value)}
                      />
                    </div>
                  ) : item.type === 'number' ? (
                    <input
                      id={`var-${item.key}`}
                      type="number"
                      className="input tabular"
                      step={item.step ?? 1}
                      value={Number(item.value)}
                      onChange={(e) => updateVariableValue(item.key, Number(e.target.value))}
                    />
                  ) : (
                    <input
                      id={`var-${item.key}`}
                      type="text"
                      className="input"
                      value={String(item.value)}
                      onChange={(e) => updateVariableValue(item.key, e.target.value)}
                    />
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div ref={cmHostRef} className="cm-host" aria-label={`Editor kode ${effectiveTab}`} />
      )}
    </div>
  );
};
