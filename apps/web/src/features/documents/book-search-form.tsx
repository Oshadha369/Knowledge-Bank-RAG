"use client";

import { Search } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function Form({ initial, onDone }: { initial: string; onDone?: (() => void) | undefined }) {
  const router = useRouter();
  const [text, setText] = useState(initial);
  return (
    <form
      role="search"
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const q = text.trim();
        if (!q) return;
        router.push(`/search?q=${encodeURIComponent(q)}`);
        onDone?.();
      }}
    >
      <Label htmlFor="library-search">Search all your books</Label>
      <div className="flex gap-2">
        <Input
          id="library-search"
          type="search"
          autoComplete="off"
          placeholder="Part of a name"
          maxLength={200}
          value={text}
          className="min-w-0 flex-1"
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="outline" aria-label="Search">
          <Search aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}

function WithCurrentSearch({ onDone }: { onDone?: (() => void) | undefined }) {
  const q = useSearchParams().get("q") ?? "";
  // A new search from the results page starts the form over with the new words.
  return <Form key={q} initial={q} onDone={onDone} />;
}

/** Search by book name across every shelf. Lives at the top of the sidebar. */
export function BookSearchForm({ onDone }: { onDone?: () => void }) {
  return (
    <Suspense fallback={<Form initial="" onDone={onDone} />}>
      <WithCurrentSearch onDone={onDone} />
    </Suspense>
  );
}
