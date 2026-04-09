"use client";
import React, { useState, useCallback } from "react";
import { useDropzone } from "react-dropzone";
import { Upload, X, Loader2, CheckCircle2 } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { uploadData, startArxivPipeline, streamArxivPipeline } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useProjectStore } from "@/store/projectStore";
import { createProject } from "@/lib/firestore";
import { useRouter } from "next/navigation";
import type { Cell } from "@/types";

interface Props {
  onClose: () => void;
}

export function DataUploader({ onClose }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [topic, setTopic] = useState("");
  const [stage, setStage] = useState<"idle" | "uploading" | "pipeline" | "done">("idle");
  const [progress, setProgress] = useState<string[]>([]);

  const { user, getIdToken } = useAuth();
  const { setDataSummary, setResearchTopic, setCells, addCell } = useProjectStore();
  const router = useRouter();

  const onDrop = useCallback((accepted: File[]) => {
    if (accepted[0]) setFile(accepted[0]);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    // Accept common types; validator below also passes .dat_0000 etc.
    accept: {
      "text/csv": [".csv"],
      "application/json": [".json"],
      "application/octet-stream": [".dat"],
      "text/plain": [".dat", ".txt"],
    },
    validator: (f) => {
      const name = f.name.toLowerCase();
      const ok =
        name.endsWith(".csv") ||
        name.endsWith(".json") ||
        name.includes(".dat");   // catches .dat, .dat_0000, .dat_0001 …
      return ok ? null : { code: "file-type", message: "Only CSV, JSON or DAT files are accepted" };
    },
    maxFiles: 1,
  });

  const addProgress = (msg: string) => setProgress((p) => [...p, msg]);

  const handleStart = async () => {
    if (!file || !topic.trim() || !user) return;

    const projectId = uuidv4();
    setStage("uploading");
    addProgress("Uploading data...");

    try {
      const idToken = await getIdToken();

      // Create Firestore project doc
      await createProject(user.uid, projectId, {
        name: file.name,
        researchTopic: topic,
        cells: [],
        graphs: [],
        chatHistory: [],
      });

      // Upload data file
      const { data_summary } = await uploadData(file, topic, projectId, idToken);
      setDataSummary(data_summary as Record<string, unknown>);
      setResearchTopic(topic);
      addProgress("Data uploaded. Starting arXiv pipeline...");
      setStage("pipeline");

      // Run arXiv pipeline via SSE
      const res = await startArxivPipeline(
        topic,
        projectId,
        data_summary as Record<string, unknown>,
        idToken
      );

      for await (const event of streamArxivPipeline(res)) {
        if (event.type === "progress") {
          addProgress(event.message as string);
        } else if (event.type === "cells") {
          setCells(event.cells as Cell[]);
        } else if (event.type === "done") {
          addProgress("Done!");
          setStage("done");
          setTimeout(() => router.push(`/project/${projectId}`), 800);
        } else if (event.type === "error") {
          addProgress(`Error: ${event.message}`);
        }
      }
    } catch (e) {
      addProgress(`Error: ${e}`);
      setStage("idle");
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl w-full max-w-lg shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a2a2a]">
          <h2 className="text-sm font-semibold text-white">New Research Project</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-300">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Drop zone */}
          <div
            {...getRootProps()}
            className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
              isDragActive
                ? "border-blue-500 bg-blue-500/10"
                : file
                ? "border-green-500/50 bg-green-500/5"
                : "border-[#2a2a2a] hover:border-[#3a3a3a]"
            }`}
          >
            <input {...getInputProps()} />
            {file ? (
              <div className="flex items-center justify-center gap-2 text-green-400 text-sm">
                <CheckCircle2 size={16} />
                {file.name}
              </div>
            ) : (
              <div className="text-gray-500 text-sm">
                <Upload size={24} className="mx-auto mb-2 text-gray-600" />
                Drag & drop a CSV, JSON, or DAT file (incl. WaveCatcher .dat_XXXX), or click to browse
              </div>
            )}
          </div>

          {/* Topic input */}
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">Research Topic</label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. gene expression analysis, climate change temperature trends..."
              className="w-full bg-[#111] border border-[#2a2a2a] rounded-lg px-3 py-2 text-sm text-gray-300 placeholder-gray-600 focus:outline-none focus:border-blue-500/50 transition-colors"
            />
          </div>

          {/* Progress log */}
          {progress.length > 0 && (
            <div className="bg-[#111] rounded-lg p-3 max-h-32 overflow-y-auto">
              {progress.map((msg, i) => (
                <div key={i} className="text-xs text-gray-400 flex items-start gap-2 mb-1">
                  <span className="text-blue-500 mt-0.5">›</span>
                  {msg}
                </div>
              ))}
            </div>
          )}

          {/* Action button */}
          <button
            onClick={handleStart}
            disabled={!file || !topic.trim() || stage === "uploading" || stage === "pipeline"}
            className="w-full py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-all flex items-center justify-center gap-2"
          >
            {(stage === "uploading" || stage === "pipeline") && (
              <Loader2 size={14} className="animate-spin" />
            )}
            {stage === "idle" && "Start Analysis"}
            {stage === "uploading" && "Uploading..."}
            {stage === "pipeline" && "Running pipeline..."}
            {stage === "done" && "Opening workspace..."}
          </button>
        </div>
      </div>
    </div>
  );
}
