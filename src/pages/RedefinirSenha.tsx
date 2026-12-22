import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

// Chega aqui pelo link de "Esqueci minha senha" (via /auth/callback, já com sessão de recuperação).
export default function RedefinirSenha() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [senha, setSenha] = useState('');
  const [confirma, setConfirma] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (senha.length < 8) return setErro('A senha precisa ter pelo menos 8 caracteres.');
    if (senha !== confirma) return setErro('As senhas precisam ser iguais.');
    setSalvando(true);
    setErro('');
    const { error } = await supabase.auth.updateUser({ password: senha });
    setSalvando(false);
    if (error) return setErro(error.message);
    toast.success('Senha alterada.');
    navigate('/', { replace: true });
  };

  return (
    <main className="min-h-dvh bg-background text-foreground p-6">
      <div className="max-w-md mx-auto mt-16 border rounded-xl p-6 bg-card space-y-4">
        <h1 className="text-2xl font-bold">Criar nova senha</h1>
        {loading ? (
          <p role="status">Carregando…</p>
        ) : !user ? (
          <>
            <p className="text-sm text-muted-foreground">O link expirou ou já foi usado. Peça um novo em "Esqueci minha senha".</p>
            <Button onClick={() => navigate('/', { replace: true })}>Voltar para entrar</Button>
          </>
        ) : (
          <form onSubmit={salvar} className="space-y-3">
            <p className="text-sm text-muted-foreground">Conta: {user.email}</p>
            <Input type="password" autoComplete="new-password" aria-label="Nova senha" placeholder="Nova senha" value={senha} onChange={(e) => setSenha(e.target.value)} required />
            <Input type="password" autoComplete="new-password" aria-label="Confirmar nova senha" placeholder="Confirmar nova senha" value={confirma} onChange={(e) => setConfirma(e.target.value)} required />
            {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
            <Button type="submit" disabled={salvando} className="w-full">{salvando ? 'Salvando…' : 'Salvar nova senha'}</Button>
          </form>
        )}
      </div>
    </main>
  );
}
