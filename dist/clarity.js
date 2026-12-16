window.clarity = window.clarity || function (...args) {
  (window.clarity.q ||= []).push(args);
};

const clarityTag = document.createElement("script");
clarityTag.async = true;
clarityTag.src = "https://www.clarity.ms/tag/zmir7rhbvx";
document.head.append(clarityTag);
