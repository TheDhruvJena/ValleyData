"use client";
import React from "react";
import type { CellOutput as CellOutputType } from "@/types";
import AnsiToHtml from "ansi-to-html";

const ansiConverter = new AnsiToHtml({ escapeXML: true });

interface Props {
  output: CellOutputType;
}

export function CellOutput({ output }: Props) {
  switch (output.output_type) {
    case "stream":
      return (
        <pre
          className="text-xs font-mono text-gray-300 whitespace-pre-wrap break-words px-3 py-1 bg-[#111] rounded"
          dangerouslySetInnerHTML={{
            __html: ansiConverter.toHtml(output.text ?? ""),
          }}
        />
      );

    case "execute_result":
    case "display_data": {
      const data = output.data ?? {};
      if (data["application/vnd.plotly.v1+json"]) {
        return (
          <div className="text-xs text-blue-400 px-3 py-1 italic">
            [Graph rendered in center panel]
          </div>
        );
      }
      if (data["text/html"]) {
        return (
          <div
            className="text-xs text-gray-300 px-3 py-1 overflow-auto max-h-48"
            dangerouslySetInnerHTML={{ __html: data["text/html"] as string }}
          />
        );
      }
      if (data["text/plain"]) {
        return (
          <pre className="text-xs font-mono text-gray-300 whitespace-pre-wrap break-words px-3 py-1">
            {data["text/plain"] as string}
          </pre>
        );
      }
      return null;
    }

    case "error":
      return (
        <div className="px-3 py-1">
          <div className="text-red-400 text-xs font-semibold">
            {output.ename}: {output.evalue}
          </div>
          {output.traceback && (
            <pre
              className="text-xs font-mono text-red-300 whitespace-pre-wrap break-words mt-1"
              dangerouslySetInnerHTML={{
                __html: ansiConverter.toHtml(output.traceback.join("\n")),
              }}
            />
          )}
        </div>
      );

    default:
      return null;
  }
}
