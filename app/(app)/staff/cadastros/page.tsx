import CadastrosDoStaff from "@/components/staff/CadastrosDoStaff";

export default function StaffCadastrosPage() {
  return (
    <div className="max-w-5xl">
      <p className="text-slate-300 text-sm mb-4">
        Mande o link para o staff preencher nome, CPF e celular pelo próprio celular, sem login. Cada prova tem o seu link.
      </p>
      <CadastrosDoStaff />
    </div>
  );
}
