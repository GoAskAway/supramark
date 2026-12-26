import { createContext, type ReactNode } from 'react';
import type { DiagramErrorInfo } from '@supramark/engines';

export type DiagramErrorFallback = (failure: {
  engine: string;
  source: string;
  error: DiagramErrorInfo;
}) => ReactNode;

export const DiagramErrorContext = createContext<DiagramErrorFallback | undefined>(undefined);
