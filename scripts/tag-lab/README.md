# Tag lab: how section 12.2 of the benchmark report was produced

Offline experiments on cached embeddings, so a classifier idea takes seconds to try instead of a 100-second pipeline run. Python 3 with numpy, scikit-learn and scipy.

```bash
export SHRUGBIT_LAB_DIR=/tmp/tag-lab && mkdir -p $SHRUGBIT_LAB_DIR
# 1. cache the vectors with the product's own embedder and context builder (needs Ollama and embeddinggemma:300m-qat-q8_0)
npx tsx scripts/dump-tag-vectors.ts --set v1 --embed embeddinggemma:300m-qat-q8_0 --out $SHRUGBIT_LAB_DIR/vec-v1-raw.json
npx tsx scripts/dump-tag-vectors.ts --set v1 --embed embeddinggemma:300m-qat-q8_0 --prefix "task: clustering | query: " --out $SHRUGBIT_LAB_DIR/vec-v1-clu.json
# (also --prefix "task: classification | query: " for vec-v1-cls.json and "task: sentence similarity | query: " for -sim.json)
cd scripts/tag-lab
python3 lab.py                                  # a Python port of the first version's sorter: reproduces its numbers
python3 exp1.py $SHRUGBIT_LAB_DIR/vec-v1-clu.json  # per-tag AUC and false alarms at 95% and 99% recall, by scorer
python3 exp2.py                                 # conformal prediction sets (safe but hold nearly everything)
python3 exp4.py $SHRUGBIT_LAB_DIR/vec-v1-cls.json 0    # accuracy at coverage, softmax vs the first version's margin
python3 exp6.py $SHRUGBIT_LAB_DIR/vec-v1-cls.json      # ridge vs logistic regression
python3 exp8.py                                 # concatenated prompt variants
python3 exp9.py $SHRUGBIT_LAB_DIR/vec-v1-clu.json 0 0.02 1   # the layered rule over the full tag space
python3 gen_aug.py $SHRUGBIT_LAB_DIR/vec-v1-raw.json $SHRUGBIT_LAB_DIR/aug-v1.json qwen3:8b-32k   # synthetic sentences from a local model
```

These scripts were used on set v1 only. The end-to-end numbers in the report come from `scripts/bench-tags-run.ts`, which runs the real pipeline. `exp9.py` is a close model of it, not the same code; where they differ, the harness is right.
