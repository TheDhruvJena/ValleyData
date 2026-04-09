"use client";
import React, { useState, useRef, useEffect, Fragment } from "react";
import { Send, Loader2 } from "lucide-react";
import { useProjectStore } from "@/store/projectStore";
import { streamChat } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { v4 as uuidv4 } from "uuid";
import type { Cell } from "@/types";

/** Render chat text with fenced code blocks highlighted. */
function ChatText({ text }: { text: string }) {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return (
    <span>
      {parts.map((part, i) => {
        if (part.startsWith("```")) {
          const lines = part.slice(3).split("\n");
          const lang = lines[0].trim();
          const code = lines.slice(1).join("\n").replace(/```$/, "").trimEnd();
          return (
            <pre
              key={i}
              className="mt-1 mb-1 bg-[#0f0f0f] border border-[#2a2a2a] rounded p-2 font-mono text-[11px] text-green-300 whitespace-pre-wrap overflow-x-auto"
            >
              {lang && <span className="text-gray-500 block text-[10px] mb-1">{lang}</span>}
              {code}
            </pre>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </span>
  );
}

export function ChatPanel() {
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const {
    chatHistory,
    appendChatMessage,
    updateLastAssistantMessage,
    finalizeLastAssistantMessage,
    dataSummary,
    cells,
    graphs,
    projectId,
    addCell,
  } = useProjectStore();

  const { getIdToken } = useAuth();

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory]);

  const handleSend = async (text: string) => {
    if (!text.trim() || isStreaming || !projectId) return;

    const userMsg = { role: "user" as const, content: text, timestamp: Date.now() };
    appendChatMessage(userMsg);
    setInput("");
    setIsStreaming(true);

    // Add empty assistant message to stream into
    appendChatMessage({ role: "assistant", content: "", timestamp: Date.now() });

    try {
      const idToken = await getIdToken();
      for await (const event of streamChat(
        text,
        projectId,
        dataSummary,
        cells,
        graphs,
        chatHistory.slice(-10),
        idToken
      )) {
        if (event.type === "text") {
          updateLastAssistantMessage(event.chunk as string);
        } else if (event.type === "new_cell") {
          addCell(event.cell as Cell);
        } else if (event.type === "finalize") {
          finalizeLastAssistantMessage(event.content as string);
        }
      }
    } catch (e) {
      updateLastAssistantMessage(`\n[Error: ${e}]`);
    } finally {
      setIsStreaming(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0f0f0f]">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[#2a2a2a] bg-[#111] shrink-0">
        <span className="text-xs font-semibold text-gray-300">AI Assistant</span>
        <p className="text-xs text-gray-600">Gemini · Claude fallback</p>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {chatHistory.length === 0 && (
          <div className="text-xs text-gray-600 text-center mt-4">
            Ask me to analyze your data, suggest models, or modify graphs.
          </div>
        )}
        {chatHistory.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] px-3 py-2 rounded-lg text-xs break-words ${
                msg.role === "user"
                  ? "bg-blue-600/30 text-blue-100"
                  : "bg-[#1a1a1a] text-gray-300 border border-[#2a2a2a]"
              }`}
            >
              {msg.content ? (
                <ChatText text={msg.content} />
              ) : (
                <span className="flex items-center gap-1 text-gray-500">
                  <Loader2 size={10} className="animate-spin" />
                  Thinking...
                </span>
              )}
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-3 py-2 border-t border-[#2a2a2a] shrink-0 bg-[#111]">
        <div className="flex gap-2 items-end">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend(input);
              }
            }}
            placeholder="Ask about your data, models, or graphs..."
            rows={2}
            className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-3 py-2 text-xs text-gray-300 placeholder-gray-600 resize-none focus:outline-none focus:border-blue-500/50 transition-colors"
          />
          <button
            onClick={() => handleSend(input)}
            disabled={isStreaming || !input.trim()}
            className="p-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors shrink-0"
          >
            {isStreaming ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Send size={14} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
