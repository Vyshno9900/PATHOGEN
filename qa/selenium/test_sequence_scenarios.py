import os
import math
import random
import pytest
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

BASE_URL = os.getenv("QA_WEB_URL", "http://127.0.0.1:5173")
CANONICAL = "ACGT"
AMBIGUOUS = "RYSWKMBDHVN"


def make_scenarios():
    scenarios = []
    for index in range(300):
        group = index % 6
        length = 80 + index // 6
        rng = random.Random(42000 + index)
        if group == 0:
            name, raw = "adenine_homopolymer", "A" * length
        elif group == 1:
            name, raw = "gc_rich_homopolymer", "G" * length
        elif group == 2:
            name, raw = "rotated_tetramer", ("ACGT"[index % 4:] + "ACGT"[:index % 4]) * (length // 4) + "ACGT"[:length % 4]
        elif group == 3:
            name, raw = "deterministic_random", "".join(rng.choice(CANONICAL) for _ in range(length))
        elif group == 4:
            name, raw = "iupac_ambiguous", "".join(rng.choice(CANONICAL if p < 0.78 else AMBIGUOUS) for p in [rng.random() for _ in range(length)])
        else:
            name, raw = "lowercase_uracil_wrapped", "\n".join(" ".join(rng.choice("acgu") for _ in range(10)) for _ in range(length // 10)) + " " + "".join(rng.choice("acgu") for _ in range(length % 10))
        scenarios.append(pytest.param((name, raw), id=f"{name}-{index:03d}"))
    return scenarios


@pytest.fixture(scope="module", autouse=True)
def offline_lookup(driver):
    # Exercise QC without submitting hundreds of synthetic sequences to NCBI.
    driver.execute_cdp_cmd("Network.enable", {})
    driver.execute_cdp_cmd("Network.setBlockedURLs", {"urls": ["*/v1/workflows/ncbi-search*"]})
    yield
    driver.execute_cdp_cmd("Network.setBlockedURLs", {"urls": []})


@pytest.mark.parametrize("scenario", make_scenarios())
def test_sequence_pipeline_scenario(driver, scenario):
    name, raw = scenario
    driver.get(BASE_URL)
    driver.find_element(By.XPATH, "//button[contains(., 'New analysis')]").click()
    field = driver.find_element(By.ID, "sequenceInput")
    field.send_keys(raw)
    driver.find_element(By.XPATH, "//button[contains(normalize-space(.), 'Validate and calculate')]").click()
    WebDriverWait(driver, 10).until(EC.visibility_of_element_located((By.CSS_SELECTOR, ".result-stats")))
    normalized = "".join(ch for ch in raw.upper() if not ch.isspace() and not ch.isdigit()).replace("U", "T")
    cards = driver.find_elements(By.CSS_SELECTOR, ".result-stats .stat-card")
    assert cards[0].find_element(By.TAG_NAME, "strong").text.replace(",", "") == str(len(normalized)), name
    canonical = [ch for ch in normalized if ch in CANONICAL]
    raw_gc = sum(ch in "GC" for ch in canonical) / len(canonical) * 100 if canonical else None
    expected_gc = math.floor(raw_gc * 1000 + 0.5) / 1000 if raw_gc is not None else None
    gc_text = cards[1].find_element(By.TAG_NAME, "strong").text
    assert gc_text == ("—" if expected_gc is None else f"{expected_gc:g}%"), name
    WebDriverWait(driver, 10).until(EC.text_to_be_present_in_element((By.CSS_SELECTOR, ".results-wrap [role=status]"), "Organism lookup unavailable"))
