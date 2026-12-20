import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LoadedProject, ProjectSummary, TelemetryData } from '../shared/types';

export const MEDIA_PROTOCOL = 'screencraft-media';

interface StoredProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  durationMs: number;
  hasWebcam: boolean;
  telemetryEventCount: number;
  screenFile: string;
  webcamFile?: string;
}

export class ProjectStorage {
  private projectsRoot: string;

  constructor() {
    this.projectsRoot = path.join(app.getPath('userData'), 'projects');
    fs.mkdirSync(this.projectsRoot, { recursive: true });
  }

  public getProjectsRoot(): string {
    return this.projectsRoot;
  }

  public resolveMediaPath(projectId: string, filename: string): string | null {
    // Prevent path traversal
    const safeId = path.basename(projectId);
    const safeFile = path.basename(filename);
    const fullPath = path.join(this.projectsRoot, safeId, safeFile);
    if (!fs.existsSync(fullPath)) return null;
    return fullPath;
  }

  public mediaUrl(projectId: string, filename: string): string {
    return `${MEDIA_PROTOCOL}://local/${encodeURIComponent(projectId)}/${encodeURIComponent(filename)}`;
  }

  public saveRecording(payload: {
    name: string;
    screenBuffer: ArrayBuffer;
    webcamBuffer?: ArrayBuffer;
    telemetry: TelemetryData;
  }): LoadedProject {
    const id = `proj_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const dirPath = path.join(this.projectsRoot, id);
    fs.mkdirSync(dirPath, { recursive: true });

    const screenFile = 'screen.webm';
    fs.writeFileSync(path.join(dirPath, screenFile), Buffer.from(payload.screenBuffer));

    let webcamFile: string | undefined;
    if (payload.webcamBuffer && payload.webcamBuffer.byteLength > 0) {
      webcamFile = 'webcam.webm';
      fs.writeFileSync(path.join(dirPath, webcamFile), Buffer.from(payload.webcamBuffer));
    }

    fs.writeFileSync(
      path.join(dirPath, 'telemetry.json'),
      JSON.stringify(payload.telemetry, null, 2),
      'utf-8',
    );

    const createdAt = new Date().toISOString();
    const meta: StoredProjectMeta = {
      id,
      name: payload.name || `Recording ${new Date().toLocaleTimeString()}`,
      createdAt,
      durationMs: payload.telemetry.durationMs,
      hasWebcam: Boolean(webcamFile),
      telemetryEventCount: payload.telemetry.events.length,
      screenFile,
      webcamFile,
    };

    fs.writeFileSync(path.join(dirPath, 'project.json'), JSON.stringify(meta, null, 2), 'utf-8');

    return {
      id: meta.id,
      name: meta.name,
      createdAt: meta.createdAt,
      dirPath,
      screenVideoUrl: this.mediaUrl(id, screenFile),
      webcamVideoUrl: webcamFile ? this.mediaUrl(id, webcamFile) : undefined,
      telemetry: payload.telemetry,
    };
  }

  public listProjects(): ProjectSummary[] {
    if (!fs.existsSync(this.projectsRoot)) return [];
    const entries = fs.readdirSync(this.projectsRoot, { withFileTypes: true });
    const summaries: ProjectSummary[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(this.projectsRoot, entry.name);
      const metaPath = path.join(dirPath, 'project.json');
      if (!fs.existsSync(metaPath)) continue;

      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StoredProjectMeta;
        summaries.push({
          id: meta.id,
          name: meta.name,
          createdAt: meta.createdAt,
          durationMs: meta.durationMs,
          hasWebcam: meta.hasWebcam,
          telemetryEventCount: meta.telemetryEventCount,
          dirPath,
        });
      } catch {
        // Skip malformed project folders
      }
    }

    return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public loadProject(projectId: string): LoadedProject {
    const safeId = path.basename(projectId);
    const dirPath = path.join(this.projectsRoot, safeId);
    const metaPath = path.join(dirPath, 'project.json');
    const telemetryPath = path.join(dirPath, 'telemetry.json');

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StoredProjectMeta;
    const telemetry = JSON.parse(fs.readFileSync(telemetryPath, 'utf-8')) as TelemetryData;

    return {
      id: meta.id,
      name: meta.name,
      createdAt: meta.createdAt,
      dirPath,
      screenVideoUrl: this.mediaUrl(meta.id, meta.screenFile),
      webcamVideoUrl: meta.webcamFile ? this.mediaUrl(meta.id, meta.webcamFile) : undefined,
      telemetry,
    };
  }

  public deleteProject(projectId: string): void {
    const safeId = path.basename(projectId);
    const dirPath = path.join(this.projectsRoot, safeId);
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  }
}
