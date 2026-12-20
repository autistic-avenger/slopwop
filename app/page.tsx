import DomainPicker from "@/components/breadcrumbs/DomainPicker";

export default function Home() {
  return (
    <>
      <div className="min-h-screen flex justify-center linear-gradient-to-b">
        <div className="mt-3 md:mt-7 text-center px-4">
          <h1 className="text-5xl font-extrabold">Slopwop</h1>
          <p className="mt-2 text-base md:text-lg italic text-black/70">
            &ldquo;One man&apos;s slop is another man&apos;s startup&rdquo;
          </p>
          <DomainPicker />
        </div>        
      </div>
    </>
  );
}
