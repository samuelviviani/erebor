import { Redirect } from "expo-router";
import { useApp } from "@/lib/store";

export default function Index() {
  const mode = useApp((s) => s.mode);
  return <Redirect href={mode ? "/home" : "/welcome"} />;
}
