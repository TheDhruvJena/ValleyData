export interface CellOutput {
  output_type: "stream" | "execute_result" | "display_data" | "error";
  text?: string;
  data?: Record<string, unknown>;
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

export interface Cell {
  id: string;
  cell_type: "code" | "markdown";
  source: string;
  outputs: CellOutput[];
}

export interface PlotlyGraph {
  id: string;
  title: string;
  spec: {
    data: unknown[];
    layout: Record<string, unknown>;
    config?: Record<string, unknown>;
  };
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  timestamp?: number;
}

export interface ArxivPaper {
  arxiv_id: string;
  title: string;
  abstract: string;
  pdf_url: string;
  authors: string[];
  figures_extracted?: number;
}

export interface DataSummary {
  columns: string[];
  dtypes: Record<string, string>;
  row_count: number;
  preview: Record<string, unknown>[];
}

export interface Project {
  id: string;
  name: string;
  researchTopic: string;
  dataFileUrl?: string;
  dataSummary?: DataSummary;
  cells: Cell[];
  graphs: PlotlyGraph[];
  chatHistory: ChatMessage[];
  arxivPapers?: ArxivPaper[];
  createdAt?: unknown;
}
