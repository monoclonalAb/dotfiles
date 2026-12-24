"""Tests for bin/workflow-models (list, get, set, add, check)."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "bin" / "workflow-models"

SAMPLE_REGISTRY = {
    "slots": {
        "naming.session_title": {
            "group": "Naming",
            "label": "Session title",
            "description": "Names Pi sidebar chats.",
            "model": "openai-codex/gpt-6-luna",
        },
        "rho.fanout_worker": {
            "group": "/rho",
            "label": "Fan-out worker",
            "description": "Parallel /rho worker.",
            "model": "openai-codex/gpt-6.3-astra",
        },
    }
}


class WorkflowModelsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.reg = self.tmp / "workflow-models.json"
        self.reg.write_text(json.dumps(SAMPLE_REGISTRY, indent=2) + "\n", encoding="utf-8")

    def run_cli(self, *args, reg=None):
        env = {**os.environ, "WORKFLOW_MODELS_FILE": str(reg or self.reg)}
        return subprocess.run(
            [str(SCRIPT), *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )

    def test_get_and_list(self):
        res = self.run_cli("get", "rho.fanout_worker")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip(), "openai-codex/gpt-6.3-astra")

        res = self.run_cli("list", "--json")
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout)
        self.assertEqual(set(data.keys()), {"naming.session_title", "rho.fanout_worker"})

        res = self.run_cli("list")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Naming", res.stdout)
        self.assertIn("rho.fanout_worker", res.stdout)

    def test_get_unknown_slot_fails(self):
        res = self.run_cli("get", "does.not.exist")
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("unknown slot", res.stderr)

    def test_set_preserves_symlink_and_supports_three_part_models(self):
        link = self.tmp / "linked.json"
        link.symlink_to(self.reg)
        model = "chutes/dealignai/DeepSeek-V4.1-Flash-1017-UNCENSORED-TEE"
        res = self.run_cli("set", "naming.session_title", model, reg=link)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(link.is_symlink(), "set must update the target without replacing the symlink")
        self.assertEqual(self.run_cli("get", "naming.session_title", reg=link).stdout.strip(), model)

    def test_set_rejects_invalid_model(self):
        res = self.run_cli("set", "naming.session_title", "not-a-provider-slash-id")
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("invalid model", res.stderr)

    def test_add_registers_new_slot(self):
        res = self.run_cli(
            "add",
            "triage.classifier",
            "google-vertex/gemini-4-neon",
            "--group",
            "Triage",
            "--label",
            "Issue classifier",
            "--description",
            "Classifies incoming issues.",
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(self.run_cli("get", "triage.classifier").stdout.strip(), "google-vertex/gemini-4-neon")

    def test_check_catches_hardcoded_models_in_code_and_prompts(self):
        fake_repo = self.tmp / "repo"
        (fake_repo / "pi" / "prompts").mkdir(parents=True)
        (fake_repo / "bin").mkdir(parents=True)
        (fake_repo / "pi" / "workflow-models.json").write_text(
            json.dumps(SAMPLE_REGISTRY, indent=2) + "\n", encoding="utf-8"
        )
        # Clean files pass.
        (fake_repo / "bin" / "ok-tool").write_text("# comment with openai-codex/gpt-6-luna\nworkflow-models get rho.fanout_worker\n")
        res = self.run_cli("check", "--repo", str(fake_repo))
        self.assertEqual(res.returncode, 0, res.stderr)

        # Hardcoded model in a prompt fails.
        (fake_repo / "pi" / "prompts" / "newflow.md").write_text("Run pi --model openai-codex/gpt-6.2-sol\n")
        res = self.run_cli("check", "--repo", str(fake_repo))
        self.assertEqual(res.returncode, 1)
        self.assertIn("pi/prompts/newflow.md:1", res.stderr)

        # Hardcoded model in a script fails too.
        (fake_repo / "bin" / "bad-tool").write_text('MODEL="anthropic/claude-opus-5-5"\n')
        res = self.run_cli("check", "--repo", str(fake_repo))
        self.assertEqual(res.returncode, 1)
        self.assertIn("bin/bad-tool:1", res.stderr)

    def test_check_passes_on_this_repository(self):
        res = self.run_cli("check", "--repo", str(REPO))
        self.assertEqual(res.returncode, 0, res.stderr)


if __name__ == "__main__":
    unittest.main()
