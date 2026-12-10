import os
import pytest
from selenium.webdriver.common.by import By

BASE_URL = os.getenv("QA_WEB_URL", "http://127.0.0.1:5173")


@pytest.mark.parametrize("label,heading", [
    ("Overview", "Analysis workspace"),
    ("New analysis", "Analyze a sequence"),
    ("Analysis history", "Analysis history"),
    ("References", "Reference library"),
])
def test_navigation_sections(driver, label, heading):
    driver.get(BASE_URL)
    driver.find_element(By.XPATH, f"//button[contains(., '{label}')]").click()
    assert heading in driver.find_element(By.CSS_SELECTOR, ".content").text
