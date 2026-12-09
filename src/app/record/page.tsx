import Nav from "../Nav";
import Recorder from "./Recorder";
import { requirePage } from "@/lib/auth";
import { allPeople } from "@/lib/recordings";

export const dynamic = "force-dynamic";

export default async function RecordPage() {
  await requirePage();
  return (
    <>
      <Nav />
      <main>
        <h1>New recording</h1>
        <Recorder people={allPeople()} />
      </main>
    </>
  );
}
