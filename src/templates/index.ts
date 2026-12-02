import { REGISTRY_BLOCKS } from './blocksRegistryRef';
import type { HyperProject } from '../types/project';

export const STARTER_TEMPLATES: HyperProject[] = REGISTRY_BLOCKS.map((b) => b.projectTemplate);
