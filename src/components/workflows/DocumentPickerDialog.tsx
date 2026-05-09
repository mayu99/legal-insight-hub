import { useEffect, useState, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useLocalDocuments } from "@/hooks/useLocalDocuments";

interface Document {
  id: string;
  name: string;
  file_path: string;
  status: string;
  file_type: string;
  uploaded_at: string;
}

interface DocumentPickerDialogProps {
  open: boolean;
  onClose: () => void;
  onSelect: (doc: Document) => void;
  workflowTitle: string;
}

export function DocumentPickerDialog({ open, onClose, onSelect, workflowTitle }: DocumentPickerDialogProps) {
  const [supabaseDocs, setSupabaseDocs] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const localDocuments = useLocalDocuments();

  // Merge Supabase + local documents (dedup by name)
  const documents = useMemo(() => {
    const supabaseNames = new Set(supabaseDocs.map((d) => d.name));
    const localOnly = localDocuments
      .filter((d) => !supabaseNames.has(d.name))
      .map((d) => ({
        id: d.id,
        name: d.name,
        file_path: d.file_path,
        status: d.status,
        file_type: d.file_type,
        uploaded_at: d.uploaded_at,
      }));
    return [...supabaseDocs, ...localOnly];
  }, [supabaseDocs, localDocuments]);

  useEffect(() => {
    if (open) {
      setLoading(true);
      supabase
        .from("documents")
        .select("id, name, file_path, status, file_type, uploaded_at")
        .order("uploaded_at", { ascending: false })
        .then(({ data }) => {
          setSupabaseDocs(data || []);
          setLoading(false);
        })
        .catch(() => {
          // Supabase unreachable — show local documents only
          setSupabaseDocs([]);
          setLoading(false);
        });
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif">Select a Document</DialogTitle>
          <DialogDescription>
            Choose a document from your Vault to run <strong>{workflowTitle}</strong>.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" />
            Loading documents...
          </div>
        ) : documents.length === 0 ? (
          <div className="text-center py-10 text-muted-foreground text-sm">
            <p>No documents in your Vault.</p>
            <p className="mt-1">Upload a document first using "Files and sources".</p>
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {documents.map((doc) => (
              <button
                key={doc.id}
                className="w-full flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-accent transition-colors"
                onClick={() => onSelect(doc)}
              >
                <FileText className="h-5 w-5 text-muted-foreground shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{doc.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {doc.file_type.toUpperCase()} · {new Date(doc.uploaded_at).toLocaleDateString()}
                  </p>
                </div>
                <Badge variant={doc.status === "analyzed" ? "default" : "secondary"} className="shrink-0 text-xs">
                  {doc.status}
                </Badge>
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
