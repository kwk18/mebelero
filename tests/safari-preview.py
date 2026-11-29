"""Capture the local demo with Safari WebDriver on macOS."""
from pathlib import Path
import sys

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait


output = Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)
with webdriver.Safari() as browser:
    browser.set_window_size(1280, 900)
    wait = WebDriverWait(browser, 30)

    def capture(name, route, selector):
        if route is not None:
            browser.get("http://localhost:8080/#/" + route)
        wait.until(lambda driver: driver.find_elements(By.CSS_SELECTOR, selector))
        browser.execute_async_script("""
            const done = arguments[arguments.length - 1];
            Promise.all([document.fonts.ready, ...Array.from(document.images)
                .filter(img => img.getBoundingClientRect().top < innerHeight)
                .map(img => img.decode())]).then(() =>
                requestAnimationFrame(() => requestAnimationFrame(() => done(true))),
                () => done(false));
        """)
        assert browser.save_screenshot(str(output / (name + ".png")))

    capture("01-home", "", ".hero-media")
    capture("02-catalog", "catalog", ".category-card")
    capture("03-wardrobe", "product/nemi-2-4", "main select")
    browser.get("http://localhost:8080/#/account")
    wait.until(lambda driver: driver.find_element(By.CSS_SELECTOR, '[data-demo="manager"]')).click()
    capture("04-manager-orders", None, ".kanban .board-card")
