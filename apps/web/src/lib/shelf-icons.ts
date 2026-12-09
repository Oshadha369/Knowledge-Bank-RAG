import {
  BookOpen,
  Briefcase,
  Calculator,
  FlaskConical,
  Globe,
  GraduationCap,
  Heart,
  Landmark,
  Library,
  Lightbulb,
  Music,
  Palette,
  type LucideIcon,
} from "lucide-react";
import type { ShelfIcon } from "@/lib/api/types";

export const SHELF_ICONS: Record<ShelfIcon, LucideIcon> = {
  book: BookOpen,
  library: Library,
  "graduation-cap": GraduationCap,
  "flask-conical": FlaskConical,
  landmark: Landmark,
  briefcase: Briefcase,
  calculator: Calculator,
  globe: Globe,
  lightbulb: Lightbulb,
  heart: Heart,
  music: Music,
  palette: Palette,
};

export const SHELF_ICON_LABELS: Record<ShelfIcon, string> = {
  book: "Book",
  library: "Library",
  "graduation-cap": "Study",
  "flask-conical": "Science",
  landmark: "History",
  briefcase: "Work",
  calculator: "Maths",
  globe: "World",
  lightbulb: "Ideas",
  heart: "Favourites",
  music: "Music",
  palette: "Art",
};

export const SHELF_ICON_KEYS = Object.keys(SHELF_ICONS) as ShelfIcon[];
