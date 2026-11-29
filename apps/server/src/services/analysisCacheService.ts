import {
  computeSha256,
  exportSchematicBom,
  exportSchematicNetlist,
  exportSchematicSvg,
  runUnifiedValidation,
  type BomExportResult,
  type NetlistExportResult,
  type SvgExportResult,
  type UnifiedValidationReport,
} from '@labware/core';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface AnalysisCacheRunners {
  runValidation?: typeof runUnifiedValidation;
  exportSvg?: typeof exportSchematicSvg;
  exportBom?: typeof exportSchematicBom;
  exportNetlist?: typeof exportSchematicNetlist;
}

export interface AnalysisCacheOptions {
  kicadCliPath?: string | null;
  maxEntries?: number;
  maxConcurrent?: number;
  runners?: AnalysisCacheRunners;
}

export interface AnalysisCacheStats {
  hits: number;
  misses: number;
  deduped: number;
  entries: number;
  inFlight: number;
}

class AsyncSemaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

/**
 * Revision-keyed cache for expensive kicad-cli artifacts (ERC + Maker validation,
 * SVG export, BOM export, Netlist export).
 *
 * Keyed by `(artifactKind, resolvedSchPath, sha256, cliKey)` so any file modification
 * automatically misses the cache without manual invalidation bugs, while repeated
 * opens, watcher bursts, and sibling endpoints (board placement, firmware, PCB advisor)
 * reuse exact results and deduplicate concurrent in-flight kicad-cli spawns.
 */
export class AnalysisCacheService {
  private readonly cache = new Map<string, unknown>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly semaphore: AsyncSemaphore;
  private readonly maxEntries: number;
  private readonly cliKey: string;
  private readonly cliOpts: { cliPath?: string | null };
  private readonly runners: Required<AnalysisCacheRunners>;
  private hits = 0;
  private misses = 0;
  private deduped = 0;

  constructor(opts: AnalysisCacheOptions = {}) {
    this.maxEntries = Math.max(8, opts.maxEntries ?? 64);
    this.semaphore = new AsyncSemaphore(Math.max(1, opts.maxConcurrent ?? 4));
    this.cliKey = opts.kicadCliPath?.trim() || 'default';
    this.cliOpts = { cliPath: opts.kicadCliPath };
    this.runners = {
      runValidation: opts.runners?.runValidation ?? runUnifiedValidation,
      exportSvg: opts.runners?.exportSvg ?? exportSchematicSvg,
      exportBom: opts.runners?.exportBom ?? exportSchematicBom,
      exportNetlist: opts.runners?.exportNetlist ?? exportSchematicNetlist,
    };
  }

  private async resolveRevisionKey(
    kind: 'validation' | 'svg' | 'bom' | 'netlist',
    schPath: string,
    knownSha256?: string,
  ): Promise<{ resolvedPath: string; key: string }> {
    const resolvedPath = path.resolve(schPath);
    const sha256 =
      knownSha256?.trim() || computeSha256(await fs.readFile(resolvedPath, 'utf8'));
    return {
      resolvedPath,
      key: `${kind}::${resolvedPath}::${sha256}::${this.cliKey}`,
    };
  }

  private getOrCompute<T>(key: string, compute: () => Promise<T>): Promise<T> {
    if (this.cache.has(key)) {
      this.hits += 1;
      const val = this.cache.get(key) as T;
      // Refresh LRU position
      this.cache.delete(key);
      this.cache.set(key, val);
      return Promise.resolve(val);
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      this.deduped += 1;
      return existing as Promise<T>;
    }

    this.misses += 1;
    const promise = this.semaphore
      .run(compute)
      .then((value) => {
        this.cache.set(key, value);
        while (this.cache.size > this.maxEntries) {
          const oldestKey = this.cache.keys().next().value;
          if (oldestKey === undefined) break;
          this.cache.delete(oldestKey);
        }
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  async getValidation(
    schPath: string,
    knownSha256?: string,
  ): Promise<UnifiedValidationReport> {
    const { resolvedPath, key } = await this.resolveRevisionKey(
      'validation',
      schPath,
      knownSha256,
    );
    return this.getOrCompute(key, () =>
      this.runners.runValidation(resolvedPath, this.cliOpts),
    );
  }

  async getSvg(schPath: string, knownSha256?: string): Promise<SvgExportResult> {
    const { resolvedPath, key } = await this.resolveRevisionKey(
      'svg',
      schPath,
      knownSha256,
    );
    return this.getOrCompute(key, () =>
      this.runners.exportSvg(resolvedPath, undefined, this.cliOpts),
    );
  }

  async getBom(schPath: string, knownSha256?: string): Promise<BomExportResult> {
    const { resolvedPath, key } = await this.resolveRevisionKey(
      'bom',
      schPath,
      knownSha256,
    );
    return this.getOrCompute(key, () =>
      this.runners.exportBom(resolvedPath, undefined, this.cliOpts),
    );
  }

  async getNetlist(
    schPath: string,
    knownSha256?: string,
  ): Promise<NetlistExportResult> {
    const { resolvedPath, key } = await this.resolveRevisionKey(
      'netlist',
      schPath,
      knownSha256,
    );
    return this.getOrCompute(key, () =>
      this.runners.exportNetlist(resolvedPath, undefined, this.cliOpts),
    );
  }

  async getOpenArtifacts(
    schPath: string,
    knownSha256?: string,
  ): Promise<{
    validation: UnifiedValidationReport;
    svg: SvgExportResult;
    bom: BomExportResult;
  }> {
    const [validation, svg, bom] = await Promise.all([
      this.getValidation(schPath, knownSha256),
      this.getSvg(schPath, knownSha256),
      this.getBom(schPath, knownSha256),
    ]);
    return { validation, svg, bom };
  }

  getStats(): AnalysisCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      deduped: this.deduped,
      entries: this.cache.size,
      inFlight: this.inFlight.size,
    };
  }

  clear(): void {
    this.cache.clear();
  }
}
