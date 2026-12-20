import React from 'react';
import { EditorView } from './components/EditorView';
import { OverlayWindowApp } from './components/OverlayHUD';
import { RecorderView } from './components/RecorderView';
import { RegionSelectorWindowApp } from './components/RegionSelector';
import { useEditorStore } from './store/useEditorStore';

export const App: React.FC = () => {
  // Dedicated transparent always-on-top floating recording overlay window
  if (typeof window !== 'undefined' && window.location.hash === '#overlay') {
    return <OverlayWindowApp />;
  }

  // Dedicated full-screen custom area rubber-band selector overlay window
  if (typeof window !== 'undefined' && window.location.hash === '#region-selector') {
    return <RegionSelectorWindowApp />;
  }

  const project = useEditorStore((s) => s.project);
  const loadProject = useEditorStore((s) => s.loadProject);

  if (project) {
    return <EditorView />;
  }

  return <RecorderView onOpenProject={loadProject} />;
};

export default App;
