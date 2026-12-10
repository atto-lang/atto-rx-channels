"""Real local Git pin-admission tests; no public fetch or guest execution."""
import os
import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / 'scripts' / 'verify-public-compiler-pin.sh'

class PinTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory(); self.addCleanup(self.t.cleanup)
        self.root=pathlib.Path(self.t.name); self.repo=self.root/'.work/oreslang-source.java'; self.repo.mkdir(parents=True)
        self.git('init','-q'); self.git('config','user.name','test'); self.git('config','user.email','test@example.invalid')
        (self.repo/'source').write_text('exact\n'); (self.repo/'.gitignore').write_text('ignored\n'); self.git('add','.'); self.git('commit','-qm','exact')
        self.head=self.git('rev-parse','HEAD'); self.tree=self.git('rev-parse','HEAD^{tree}'); (self.root/'compiler.lock').write_text(self.head+'\n')
    def git(self,*args): return subprocess.check_output(['git','-C',str(self.repo),*args],text=True).strip()
    def check(self,ok,**kw):
        env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}; env.update(EXPECTED_COMPILER=self.head,EXPECTED_TREE=self.tree); env.update(kw)
        p=subprocess.run(['bash',str(SCRIPT)],cwd=self.root,env=env,capture_output=True,text=True)
        self.assertEqual(p.returncode,0 if ok else 65,p.stdout+p.stderr); self.assertIn('COMPILER_PIN_VERIFIED' if ok else 'COMPILER_PIN_DENIED',p.stdout+p.stderr)
    def test_exact(self): self.check(True)
    def test_wrong_tree(self): self.check(False,EXPECTED_TREE='0'*40)
    def test_wrong_commit_same_tree(self):
        self.git('commit','--allow-empty','-qm','different commit'); self.check(False)
    def test_lock_mismatch(self): (self.root/'compiler.lock').write_text('0'*40); self.check(False)
    def test_dirty(self): (self.repo/'source').write_text('changed'); self.check(False)
    def test_index(self): (self.repo/'source').write_text('changed'); self.git('add','source'); self.check(False)
    def test_untracked(self): (self.repo/'shadow').write_text('shadow'); self.check(False)
    def test_ignored(self): (self.repo/'ignored').write_text('shadow'); self.check(False)
    def test_git_env(self): self.check(False,GIT_DIR=str(self.repo/'.git'))
    def test_symlink_lock(self):
        p=self.root/'compiler.lock'; p.rename(self.root/'other'); p.symlink_to('other'); self.check(False)
    def test_symlink_checkout(self):
        p=self.repo; p.rename(self.root/'other'); p.symlink_to(self.root/'other',target_is_directory=True); self.check(False)
    def test_malformed(self): self.check(False,EXPECTED_COMPILER='bad')
if __name__=='__main__': unittest.main(verbosity=2)
