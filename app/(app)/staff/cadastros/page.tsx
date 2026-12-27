import CadastrosDoStaff from "@/components/staff/CadastrosDoStaff";

export default function StaffCadastrosPage() {
  return (
    <div className="max-w-5xl">
      <p className="text-slate-300 text-sm mb-4">
        O staff escaneia o QR Code, preenche nome, CPF e o número do celular que está pegando. Trocou de celular? Escaneia de
        novo, digita o CPF e o novo número. Cada prova tem o seu link.
      </p>
      <CadastrosDoStaff />
    </div>
  );
}
